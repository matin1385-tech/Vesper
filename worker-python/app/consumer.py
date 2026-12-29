import asyncio
import json
import logging
from datetime import datetime, timezone

import aio_pika
from pymongo.database import Database

from . import config
from .logging_ctx import request_id_var
from .progress_batcher import WatchProgressBatcher
from .transcoder import process_transcode_job

logger = logging.getLogger("vesper.consumer")


class AsyncRabbitConsumers:
    def __init__(self, db: Database, batcher: WatchProgressBatcher):
        self.db = db
        self.batcher = batcher
        self.connected = False
        self._conn: aio_pika.abc.AbstractRobustConnection | None = None
        self._channel: aio_pika.abc.AbstractChannel | None = None
        self._main_ex: aio_pika.abc.AbstractExchange | None = None

    async def start(self):
        while True:
            try:
                self._conn = await aio_pika.connect_robust(config.RABBITMQ_URL)
                channel = await self._conn.channel()
                self._channel = channel
                await channel.set_qos(prefetch_count=8)

                # Declare DLX/DLQ + main exchange topology
                dlx = await channel.declare_exchange(
                    config.DLX_EXCHANGE, aio_pika.ExchangeType.FANOUT, durable=True
                )
                dlq = await channel.declare_queue(config.DLQ_QUEUE, durable=True)
                await dlq.bind(dlx)

                main_ex = await channel.declare_exchange(
                    config.MAIN_EXCHANGE, aio_pika.ExchangeType.DIRECT, durable=True
                )
                self._main_ex = main_ex
                dlx_args = {"x-dead-letter-exchange": config.DLX_EXCHANGE}

                q_transcode = await channel.declare_queue(
                    config.TRANSCODE_QUEUE, durable=True, arguments=dlx_args
                )
                await q_transcode.bind(main_ex, routing_key="media.transcode")

                q_progress = await channel.declare_queue(
                    config.PROGRESS_QUEUE, durable=True, arguments=dlx_args
                )
                await q_progress.bind(main_ex, routing_key="playback.progress")

                q_events = await channel.declare_queue(
                    config.EVENTS_QUEUE, durable=True, arguments=dlx_args
                )
                await q_events.bind(main_ex, routing_key="app.event")

                await q_transcode.consume(self._on_transcode)
                await q_progress.consume(self._on_progress)
                await q_events.consume(self._on_event)

                self.connected = True
                logger.info("aio-pika consumers active on transcode, watch_progress, events (with DLQ)")
                return
            except Exception as exc:
                self.connected = False
                logger.warning("RabbitMQ connect failed (%s); retrying in 3s...", exc)
                await asyncio.sleep(3)

    async def stop(self):
        self.connected = False
        if self._conn:
            await self._conn.close()

    async def publish_transcode_job(self, payload: dict, request_id: str = "-") -> bool:
        """Publishes a media transcode job to RabbitMQ so the FFmpeg worker creates HLS + 5s preview."""
        if not self._main_ex:
            logger.warning("RabbitMQ exchange not initialized; cannot publish transcode job")
            return False
        body = json.dumps(payload).encode("utf-8")
        msg = aio_pika.Message(
            body=body,
            content_type="application/json",
            delivery_mode=aio_pika.DeliveryMode.PERSISTENT,
            headers={"x-request-id": request_id},
        )
        await self._main_ex.publish(msg, routing_key="media.transcode")
        return True

    def _bind_req_id(self, message: aio_pika.abc.AbstractIncomingMessage, body: dict):
        hdr = (message.headers or {}).get("x-request-id")
        req_id = str(hdr or body.get("request_id") or "-")
        return request_id_var.set(req_id)

    async def _on_transcode(self, message: aio_pika.abc.AbstractIncomingMessage):
        token = None
        try:
            payload = json.loads(message.body.decode("utf-8"))
            token = self._bind_req_id(message, payload)
            await asyncio.to_thread(process_transcode_job, self.db, payload)
            await message.ack()
        except Exception:
            logger.exception("Transcode job failed; routing to DLQ '%s'", config.DLQ_QUEUE)
            await message.reject(requeue=False)
        finally:
            if token:
                request_id_var.reset(token)

    async def _on_progress(self, message: aio_pika.abc.AbstractIncomingMessage):
        token = None
        try:
            payload = json.loads(message.body.decode("utf-8"))
            token = self._bind_req_id(message, payload)
            await self.batcher.enqueue(payload)
            await message.ack()
        except Exception:
            logger.exception("Invalid watch_progress payload; routing to DLQ")
            await message.reject(requeue=False)
        finally:
            if token:
                request_id_var.reset(token)

    async def _on_event(self, message: aio_pika.abc.AbstractIncomingMessage):
        token = None
        try:
            payload = json.loads(message.body.decode("utf-8"))
            token = self._bind_req_id(message, payload)
            await asyncio.to_thread(
                self.db["activity_logs"].insert_one,
                {
                    "request_id": request_id_var.get("-"),
                    "event_type": str(payload.get("event_type", "EVENT")),
                    "username": str(payload.get("username", "")),
                    "movie_id": payload.get("movie_id"),
                    "details": str(payload.get("details", "")),
                    "created_at": datetime.now(timezone.utc),
                },
            )
            await message.ack()
        except Exception:
            logger.exception("Event processing failed; routing to DLQ")
            await message.reject(requeue=False)
        finally:
            if token:
                request_id_var.reset(token)
