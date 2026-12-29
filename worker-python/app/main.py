import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from pydantic import BaseModel
from pymongo import MongoClient

from . import config
from .consumer import RabbitEventConsumer
from .recommender import recommend_movies
from .seeder import run_startup_init

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("shafaq.worker")

mongo_client = MongoClient(config.MONGO_URI)
db = mongo_client[config.MONGO_DB_NAME]
consumer = RabbitEventConsumer(db)


@asynccontextmanager
async def lifespan(app: FastAPI):
    run_startup_init(db)
    consumer.start()
    logger.info("Shafaq Python Worker & Recommender ready.")
    yield
    consumer.stop()
    mongo_client.close()


app = FastAPI(title="Shafaq Python Worker & Recommender", lifespan=lifespan)


class RecommendPayload(BaseModel):
    query: str


@app.get("/health")
def health():
    try:
        mongo_client.admin.command("ping")
        mongo_ok = True
    except Exception:
        mongo_ok = False
    return {
        "status": "ok" if mongo_ok and consumer.connected else "degraded",
        "service": "shafaq-python-worker",
        "mongodb": mongo_ok,
        "rabbitmq_consumer": consumer.connected,
    }


@app.post("/recommend")
def recommend(payload: RecommendPayload):
    return recommend_movies(db, payload.query)
