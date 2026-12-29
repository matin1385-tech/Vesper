import logging
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from pymongo import MongoClient

from . import config
from .assistant import stream_assistant_sse
from .consumer import AsyncRabbitConsumers
from .importer import enrich_missing_trailers, get_available_sources, sync_catalog
from .logging_ctx import request_id_var, setup_logging
from .progress_batcher import WatchProgressBatcher
from .seeder import run_startup_init

setup_logging()
logger = logging.getLogger("vesper.worker")

mongo_client = MongoClient(config.MONGO_URI)
db = mongo_client[config.MONGO_DB_NAME]
batcher = WatchProgressBatcher(db)
consumers = AsyncRabbitConsumers(db, batcher)


@asynccontextmanager
async def lifespan(app: FastAPI):
    run_startup_init(db)
    batcher.start()
    await consumers.start()
    logger.info("Vesper v3.0 Python Media & AI Worker ready.")
    yield
    await consumers.stop()
    await batcher.stop()
    mongo_client.close()


app = FastAPI(title="Vesper v3.0 Media & AI Worker", lifespan=lifespan)


@app.middleware("http")
async def request_id_middleware(request: Request, call_next):
    req_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    token = request_id_var.set(req_id)
    try:
        response = await call_next(request)
        response.headers["x-request-id"] = req_id
        return response
    finally:
        request_id_var.reset(token)


class AssistantQuery(BaseModel):
    query: str


class ImportSyncRequest(BaseModel):
    source: str = "all"
    query: str | None = None
    limit: int = 5
    ingest_video: bool = False
    lang: str = "en-US"


class EnrichTrailersRequest(BaseModel):
    limit: int = 10


@app.get("/health")
def health():
    try:
        mongo_client.admin.command("ping")
        mongo_ok = True
    except Exception:
        mongo_ok = False
    return {
        "status": "ok" if mongo_ok and consumers.connected else "degraded",
        "service": "vesper-python-worker-v3",
        "mongodb": mongo_ok,
        "rabbitmq_consumer": consumers.connected,
    }


@app.post("/assistant/stream")
async def assistant_stream(payload: AssistantQuery):
    return StreamingResponse(
        stream_assistant_sse(db, payload.query),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/import/sources")
def import_sources():
    return {"sources": get_available_sources()}


@app.post("/import/sync")
async def import_sync(payload: ImportSyncRequest):
    return await sync_catalog(
        db=db,
        consumers=consumers,
        source=payload.source,
        query=payload.query,
        limit=payload.limit,
        ingest_video=payload.ingest_video,
        lang=payload.lang,
    )


@app.post("/import/enrich-trailers")
async def import_enrich_trailers(payload: EnrichTrailersRequest):
    return await enrich_missing_trailers(db=db, limit=payload.limit)
