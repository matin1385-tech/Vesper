# Shafaq — Films After Dusk

**Shafaq** is a full-stack cinema & streaming platform built with a polyglot microservice architecture: **React + TypeScript** frontend, **Rust (Axum)** API backend, **Python (FastAPI + Pika)** recommendation & media worker, **MongoDB**, **MinIO**, **RabbitMQ**, and **Docker**.

---

## Architecture

- **`frontend/` (React 19 + Vite + TypeScript + Nginx):**
  - Twilight glassmorphic cinema UI with interactive 2D `<canvas>` backdrop (floating 35mm film frames, spinning projector reels, kinetic news marquee, projector spotlight & dust motes).
  - 3D angled genre shelves, Screening Room cursor flashlight & spotlight modal, Watch/Trailer player, News reader, Watchlist, JWT Auth, and bilingual (EN/FA) Film Assistant chat.
- **`backend-rust/` (Rust + Axum + MongoDB + Lapin + Native SigV4 S3):**
  - High-performance REST API (`/api/movies`, `/api/news`, `/api/watchlist`, `/api/auth`, `/api/recommend`, `/api/activity`, `/api/health`).
  - Argon2 password hashing + JWT authentication, native AWS SigV4 poster uploads to MinIO, and durable RabbitMQ event publishing.
- **`worker-python/` (Python + FastAPI + Pika + PyMongo + Boto3 + Pillow):**
  - Initializes the MinIO `shafaq-media` bucket and seeds 25 films, posters, and news stories into MongoDB & MinIO.
  - Consumes RabbitMQ `shafaq.events` to persist `activity_logs` and optimize uploaded posters in MinIO via Pillow.
  - Serves the bilingual (English + Persian) mood/genre/cast Film Assistant recommendation engine (`/recommend`).

---

## Quick Start (Docker)

```bash
cp .env.example .env
docker compose up --build -d
```

### Services & Dashboards

- **Shafaq Web App:** http://127.0.0.1:8000
- **Rust API Health:** http://127.0.0.1:8000/api/health (or direct on http://127.0.0.1:8081/api/health)
- **MinIO Console:** http://127.0.0.1:9005 (`minioadmin` / `minioadmin`)
- **RabbitMQ Management:** http://127.0.0.1:15674 (`shafaq` / `shafaq`)
- **MongoDB:** `localhost:27019`
