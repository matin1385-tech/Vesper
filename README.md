# Shafaq v3.0 — Production Streaming Microservices Platform

**Shafaq** ("films after dusk") is a production-ready streaming platform architected across **React + TypeScript + TanStack Query + `hls.js`**, **Rust (Axum 0.8)**, **Python (FastAPI + `aio-pika` + FFmpeg)**, **MongoDB**, **MinIO**, **RabbitMQ (with DLX/DLQ)**, and **Docker Compose**.

---

## Key Capabilities (v3.0)

- **Frontend (`frontend/`):**
  - Twilight glassmorphic UI with cleaned CSS (no dead prototype classes), CSS Logical Properties (`margin-inline` / `padding-inline`) for LTR & RTL (`EN / FA`), and high-contrast glass scrims.
  - GPU-friendly `CinemaCanvas` that pauses automatically on `document.hidden` and `/watch/:slug`, avoids `shadowBlur`, and honors the **Low Motion / Performance Mode** toggle.
  - Proper routes (`/`, `/movie/:slug`, `/watch/:slug`, `/screening-room`, `/news`, `/watchlist`, `/login`, `/register`) + TanStack Query with **Optimistic UI** Watchlist toggles.
  - **Movies & Series** (Season/Episode selector + Next Episode), **Continue Watching** row with progress bars, **Quick Filters & Sorting**, **Mobile `IntersectionObserver` Screening Room** with muted 5s teasers, **Community Reviews**, **Live WebSocket Watch Party**, and **Streaming AI Film Assistant** with quick-prompt chips.
- **Core API & Real-Time Gateway (`backend-rust/`):**
  - Rust + Axum 0.8: Argon2/JWT Auth & User Preferences, MongoDB compound-indexed queries, short-lived **MinIO Presigned URLs** + **Authenticated HLS AES-128 Key Delivery** (`/api/stream/key/:id`) without proxying video bytes, WebSocket Watch Party (`/api/ws/party/:room_id`), SSE Assistant proxy, and `X-Request-ID` correlation logging.
- **Media Transcoding & AI Worker (`worker-python/`):**
  - FastAPI + `aio-pika` + **FFmpeg**: Multi-bitrate HLS (`720p` + `480p` + `master.m3u8` + AES-128 encryption) & `<500KB` 5-second muted preview `.mp4` generation, **Dead Letter Queue (`shafaq.dlq`)** + idempotent job tracking, **Batched `watch_progress` `bulk_write` consumer**, and **Streaming Semantic/LLM Film Assistant**.

---

## Quick Start

```bash
cp .env.example .env
docker compose up --build -d
python3 tests/e2e_test.py
```

- **Web App:** http://127.0.0.1:8000
- **Rust API Health:** http://127.0.0.1:8000/api/health
- **MinIO Console:** http://127.0.0.1:9005 (`minioadmin` / `minioadmin`)
- **RabbitMQ Management:** http://127.0.0.1:15674 (`shafaq` / `shafaq`)
- **MongoDB:** `localhost:27019`
