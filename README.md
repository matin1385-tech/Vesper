# Vesper — Cinema & Streaming Platform

**Vesper** hosts parallel, independently maintainable versioned architectures of the cinema & streaming platform.

## Branching Model

All version branches diverge from `main` and remain open-ended for independent development (they do not merge back into `main`):

- **`main`** — Repository baseline and shared Git/Docker configuration.
- **`v1.0`** — Django 5.2 monolith upgraded with MongoDB (`django-mongodb-backend`), MinIO (`django-storages`), RabbitMQ + Celery, and Docker Compose.
- **`v2.0`** — **Shafaq** polyglot microservice platform: React + TypeScript dusk cinema UI, Rust (`axum`) API with Argon2/JWT & native MinIO SigV4, Python (`FastAPI` + `pika`) bilingual recommender & media worker, MongoDB, MinIO, RabbitMQ, and Docker Compose.

All commits follow the [Conventional Commits](https://www.conventionalcommits.org/) specification.
