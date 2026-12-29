import io
import json
import logging
import threading
import time
from datetime import datetime, timezone

import pika
from bson import ObjectId
from PIL import Image
from pymongo.database import Database

from . import config
from .seeder import get_s3_client

logger = logging.getLogger("shafaq.consumer")


class RabbitEventConsumer:
    def __init__(self, db: Database):
        self.db = db
        self.connected = False
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run_loop, daemon=True, name="rabbitmq-consumer")

    def start(self):
        self._thread.start()

    def stop(self):
        self._stop.set()

    def _optimize_poster(self, movie_id: str | None, poster_key: str | None, movie_title: str):
        if not poster_key:
            return
        try:
            s3 = get_s3_client()
            obj = s3.get_object(Bucket=config.MINIO_BUCKET_NAME, Key=poster_key)
            raw_bytes = obj["Body"].read()

            img = Image.open(io.BytesIO(raw_bytes))
            orig_size = img.size
            max_size = (800, 1200)
            if orig_size[0] <= max_size[0] and orig_size[1] <= max_size[1] and len(raw_bytes) <= 350_000:
                return

            if img.mode in ("RGBA", "P"):
                img = img.convert("RGB")
            img.thumbnail(max_size, Image.Resampling.LANCZOS)

            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=85, optimize=True)
            optimized = buf.getvalue()

            if len(optimized) < len(raw_bytes):
                s3.put_object(
                    Bucket=config.MINIO_BUCKET_NAME,
                    Key=poster_key,
                    Body=optimized,
                    ContentType="image/jpeg",
                )
                self.db["activity_logs"].insert_one(
                    {
                        "event_type": "POSTER_OPTIMIZED",
                        "username": "worker",
                        "movie_title": movie_title,
                        "details": f"Resized {orig_size} -> {img.size} ({len(raw_bytes)}B -> {len(optimized)}B)",
                        "created_at": datetime.now(timezone.utc),
                    }
                )
                if movie_id and ObjectId.is_valid(movie_id):
                    self.db["movies"].update_one(
                        {"_id": ObjectId(movie_id)},
                        {"$set": {"poster_optimized": True}},
                    )
                logger.info("Optimized MinIO poster '%s' for '%s'", poster_key, movie_title)
        except Exception:
            logger.exception("Failed optimizing poster '%s'", poster_key)

    def _handle_message(self, ch, method, properties, body: bytes):
        try:
            event = json.loads(body.decode("utf-8"))
            event_type = str(event.get("event_type", "UNKNOWN"))
            username = str(event.get("username", ""))
            movie_title = str(event.get("movie_title", ""))
            details = str(event.get("details", ""))

            self.db["activity_logs"].insert_one(
                {
                    "event_type": event_type,
                    "username": username,
                    "movie_title": movie_title,
                    "details": details,
                    "created_at": datetime.now(timezone.utc),
                }
            )
            logger.info("Processed RabbitMQ event %s (user=%s, movie=%s)", event_type, username, movie_title)

            if event_type == "POSTER_UPLOADED":
                self._optimize_poster(
                    event.get("movie_id"),
                    event.get("poster_key"),
                    movie_title,
                )

            ch.basic_ack(delivery_tag=method.delivery_tag)
        except Exception:
            logger.exception("Error processing RabbitMQ message")
            ch.basic_nack(delivery_tag=method.delivery_tag, requeue=False)

    def _run_loop(self):
        while not self._stop.is_set():
            try:
                params = pika.URLParameters(config.RABBITMQ_URL)
                params.heartbeat = 30
                conn = pika.BlockingConnection(params)
                channel = conn.channel()
                channel.queue_declare(queue=config.EVENTS_QUEUE, durable=True)
                channel.basic_qos(prefetch_count=5)
                channel.basic_consume(
                    queue=config.EVENTS_QUEUE,
                    on_message_callback=self._handle_message,
                )
                self.connected = True
                logger.info("RabbitMQ consumer listening on queue '%s'", config.EVENTS_QUEUE)
                channel.start_consuming()
            except Exception as exc:
                self.connected = False
                logger.warning("RabbitMQ consumer disconnected (%s); retrying in 3s...", exc)
                time.sleep(3)
