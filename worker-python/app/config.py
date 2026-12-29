import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

MONGO_URI = os.environ.get("MONGO_URI", "mongodb://mongodb:27017")
MONGO_DB_NAME = os.environ.get("MONGO_DB_NAME", "shafaq")

RABBITMQ_URL = os.environ.get("RABBITMQ_URL", "amqp://shafaq:shafaq@rabbitmq:5672/%2f")
EVENTS_QUEUE = "shafaq.events"

MINIO_ENDPOINT_URL = os.environ.get("MINIO_ENDPOINT_URL", "http://minio:9000")
MINIO_ROOT_USER = os.environ.get("MINIO_ROOT_USER", "minioadmin")
MINIO_ROOT_PASSWORD = os.environ.get("MINIO_ROOT_PASSWORD", "minioadmin")
MINIO_BUCKET_NAME = os.environ.get("MINIO_BUCKET_NAME", "shafaq-media")
MINIO_PUBLIC_BASE_URL = os.environ.get(
    "MINIO_PUBLIC_BASE_URL",
    f"http://localhost:9004/{MINIO_BUCKET_NAME}",
).rstrip("/")

AUTO_SEED_FROM_SQLITE = os.environ.get("AUTO_SEED_FROM_SQLITE", "true").lower() in (
    "1",
    "true",
    "yes",
    "on",
)
SEED_SQLITE_PATH = BASE_DIR / "seed_data" / "db.sqlite3"
SEED_MEDIA_DIR = BASE_DIR / "seed_data" / "media"


def poster_url(poster_key: str | None) -> str | None:
    if not poster_key:
        return None
    key = poster_key.strip().lstrip("/")
    if not key:
        return None
    if key.startswith(("http://", "https://")):
        return key
    return f"{MINIO_PUBLIC_BASE_URL}/{key}"
