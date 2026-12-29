import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

MONGO_URI = os.environ.get("MONGO_URI", "mongodb://mongodb:27017")
MONGO_DB_NAME = os.environ.get("MONGO_DB_NAME", "shafaq_v3")

RABBITMQ_URL = os.environ.get("RABBITMQ_URL", "amqp://shafaq:shafaq@rabbitmq:5672/%2f")
MAIN_EXCHANGE = "shafaq.direct"
DLX_EXCHANGE = "shafaq.dlx"
DLQ_QUEUE = "shafaq.dlq"
TRANSCODE_QUEUE = "shafaq.transcode"
PROGRESS_QUEUE = "shafaq.watch_progress"
EVENTS_QUEUE = "shafaq.events"

MINIO_ENDPOINT_URL = os.environ.get("MINIO_ENDPOINT_URL", "http://minio:9000").rstrip("/")
MINIO_PUBLIC_ENDPOINT = os.environ.get("MINIO_PUBLIC_ENDPOINT", "http://localhost:9004").rstrip("/")
MINIO_ROOT_USER = os.environ.get("MINIO_ROOT_USER", "minioadmin")
MINIO_ROOT_PASSWORD = os.environ.get("MINIO_ROOT_PASSWORD", "minioadmin")
MINIO_BUCKET_NAME = os.environ.get("MINIO_BUCKET_NAME", "shafaq-media")

AUTO_SEED_FROM_SQLITE = os.environ.get("AUTO_SEED_FROM_SQLITE", "true").lower() in ("1", "true", "yes")
ENABLE_SAMPLE_HLS_SEED = os.environ.get("ENABLE_SAMPLE_HLS_SEED", "true").lower() in ("1", "true", "yes")

PROGRESS_BATCH_SIZE = int(os.environ.get("PROGRESS_BATCH_SIZE", "50"))
PROGRESS_FLUSH_INTERVAL_SECS = float(os.environ.get("PROGRESS_FLUSH_INTERVAL_SECS", "2.0"))

LLM_API_URL = os.environ.get("LLM_API_URL", "").strip()
LLM_API_KEY = os.environ.get("LLM_API_KEY", "").strip()
LLM_MODEL = os.environ.get("LLM_MODEL", "gpt-4o-mini").strip()

SEED_SQLITE_PATH = BASE_DIR / "seed_data" / "db.sqlite3"
SEED_MEDIA_DIR = BASE_DIR / "seed_data" / "media"


def public_asset_url(key: str | None) -> str | None:
    if not key:
        return None
    clean = key.strip().lstrip("/")
    if not clean:
        return None
    if clean.startswith(("http://", "https://")):
        return clean
    return f"{MINIO_PUBLIC_ENDPOINT}/{MINIO_BUCKET_NAME}/{clean}"
