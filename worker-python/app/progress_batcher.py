import asyncio
import logging
from datetime import datetime, timezone

from bson import ObjectId
from pymongo import UpdateOne
from pymongo.database import Database

from . import config

logger = logging.getLogger("vesper.progress_batcher")


class WatchProgressBatcher:
    """Buffers 15-second playback heartbeats from RabbitMQ and flushes them in MongoDB bulk_write batches."""

    def __init__(self, db: Database):
        self.db = db
        self._lock = asyncio.Lock()
        self._buffer: dict[tuple[str, str, str | None], dict] = {}
        self._task: asyncio.Task | None = None
        self._running = False

    def start(self):
        self._running = True
        self._task = asyncio.create_task(self._flush_loop())

    async def stop(self):
        self._running = False
        if self._task:
            self._task.cancel()
        await self.flush()

    async def enqueue(self, payload: dict):
        key = (
            str(payload["user_id"]),
            str(payload["movie_id"]),
            payload.get("episode_id") or None,
        )
        should_flush = False
        async with self._lock:
            # Keep the latest timestamp per (user, movie, episode) inside the batch window
            self._buffer[key] = payload
            if len(self._buffer) >= config.PROGRESS_BATCH_SIZE:
                should_flush = True
        if should_flush:
            await self.flush()

    async def flush(self):
        async with self._lock:
            if not self._buffer:
                return
            items = list(self._buffer.values())
            self._buffer.clear()

        ops = []
        now = datetime.now(timezone.utc)
        for item in items:
            try:
                user_oid = ObjectId(item["user_id"])
                movie_oid = ObjectId(item["movie_id"])
                ep_raw = item.get("episode_id")
                ep_oid = ObjectId(ep_raw) if ep_raw else None
            except Exception:
                continue

            ops.append(
                UpdateOne(
                    {"user_id": user_oid, "movie_id": movie_oid, "episode_id": ep_oid},
                    {
                        "$set": {
                            "position_sec": float(item["position_sec"]),
                            "duration_sec": float(item["duration_sec"]),
                            "percent": float(item["percent"]),
                            "completed": bool(item.get("completed", False)),
                            "updated_at": now,
                        }
                    },
                    upsert=True,
                )
            )

        if ops:
            await asyncio.to_thread(self.db["watch_progress"].bulk_write, ops, ordered=False)
            logger.info("Flushed %d watch_progress heartbeats to MongoDB in bulk", len(ops))

    async def _flush_loop(self):
        while self._running:
            await asyncio.sleep(config.PROGRESS_FLUSH_INTERVAL_SECS)
            try:
                await self.flush()
            except Exception:
                logger.exception("Error flushing watch_progress batch")
