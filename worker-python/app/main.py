import asyncio
import logging
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from pymongo import MongoClient

from . import config
from .assistant import stream_assistant_sse
from .cinemeta import (
    cache_cinemeta_posters_to_minio,
    drip_cache_missing_posters,
    enrich_catalog_descriptions,
    fetch_discover_catalog,
    fetch_discover_meta,
    hydrate_series_episodes,
    sync_cinemeta_to_mongodb,
)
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
    if db["movies"].count_documents({"source": "cinemeta"}) < 100:
        try:
            await sync_cinemeta_to_mongodb(db)
        except Exception as exc:
            logger.warning("Initial Cinemeta MongoDB sync skipped: %s", exc)
    enrich_catalog_descriptions(db)
    batcher.start()
    await consumers.start()
    drip_task = asyncio.create_task(drip_cache_missing_posters(db))
    logger.info("Vesper v3.0 Python Media & AI Worker ready.")
    yield
    drip_task.cancel()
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


@app.get("/discover/catalog")
async def discover_catalog(
    media_type: str = "all",
    feed: str = "top",
    genre: str | None = None,
    search: str | None = None,
    skip: int = 0,
    limit: int = 50,
):
    try:
        return await fetch_discover_catalog(
            media_type=media_type,
            feed=feed,
            genre=genre,
            search=search,
            skip=skip,
            limit=limit,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Live catalog unavailable: {type(exc).__name__}: {exc}") from exc


@app.get("/discover/meta/{media_type}/{imdb_id}")
async def discover_meta(media_type: str, imdb_id: str):
    try:
        item = await fetch_discover_meta(media_type=media_type, imdb_id=imdb_id)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Live metadata unavailable: {type(exc).__name__}: {exc}") from exc
    if not item:
        raise HTTPException(status_code=404, detail="Title not found in live catalog")
    return item


@app.post("/discover/sync-db")
async def discover_sync_db(max_skip: int = 450, cache_posters: bool = True):
    meta_res = await sync_cinemeta_to_mongodb(db, max_skip=max_skip, include_genres=True)
    desc_res = enrich_catalog_descriptions(db)
    poster_res = await cache_cinemeta_posters_to_minio(db) if cache_posters else None
    return {"catalog": meta_res, "descriptions": desc_res, "posters": poster_res}


@app.post("/discover/hydrate-series/{slug}")
async def discover_hydrate_series(slug: str):
    return await hydrate_series_episodes(db, slug)


@app.post("/discover/enrich-descriptions")
def discover_enrich_descriptions():
    return enrich_catalog_descriptions(db)
