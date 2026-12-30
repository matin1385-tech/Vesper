.PHONY: up down rebuild sync-new clean-docker

# Start all services WITHOUT rebuilding images or re-downloading anything
up:
	docker compose up -d

down:
	docker compose down

# Rebuild only one changed service (e.g. `make rebuild SERVICE=frontend`) and prune dangling layers
rebuild:
	@if [ -z "$(SERVICE)" ]; then echo "Usage: make rebuild SERVICE=frontend|backend-rust|worker-python"; exit 1; fi
	docker compose up -d --no-deps --build $(SERVICE)
	docker image prune -f

# Incrementally add only NEW Cinemeta titles & cache only NEW posters in MinIO (preserves all existing data)
sync-new:
	docker compose exec -T worker-python python3 -c "import asyncio; from pymongo import MongoClient; from app import config; from app.cinemeta import sync_cinemeta_to_mongodb, cache_cinemeta_posters_to_minio; db=MongoClient(config.MONGO_URI)[config.MONGO_DB_NAME]; print(asyncio.run(sync_cinemeta_to_mongodb(db))); print(asyncio.run(cache_cinemeta_posters_to_minio(db)))"

# Safely reclaim dangling Docker images and old build cache without touching MongoDB/MinIO volumes
clean-docker:
	docker image prune -f
	docker builder prune -f --reserved-space=1GB
	docker system df
