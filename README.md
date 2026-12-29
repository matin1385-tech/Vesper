# 🎬 MyFlix — The Smart Mini Streaming Platform

**MyFlix** is a Django-powered streaming web app inspired by Netflix.  
Users can register, browse a rich movie catalog, watch trailers in-app, and manage personalized watchlists.  

This isn’t just another CRUD project — it’s the foundation for a **data-driven entertainment platform** that combines personalization, media discovery, and AI-powered insights.  

---

## 🚀 Vision

MyFlix aims to evolve from a simple catalog into a **smart streaming companion**, where content meets intelligence.  
Upcoming features will take the experience far beyond static browsing:

### 🎯 1. AI-Powered Movie Recommendations
A recommendation engine that learns from user behavior — searches, watchlists, and viewing patterns — to suggest films that fit the user’s taste.

### 📰 2. Movie News & Insights Hub
A live feed of curated film and streaming news, keeping users engaged and informed about the latest in entertainment.

### 🤖 3. Built-in Movie Chatbot
A specialized chatbot trained on film data to:
- Recommend titles based on user mood or genre preferences
- Provide trivia, fun facts, and curated suggestions

### 👤 4. Actor & Director Profiles
Clicking on an actor or director’s name opens a **biography page** featuring:
- Career highlights and personal bio
- Related movies from the catalog
- Quick “Add to Watchlist” and viewing options

### 💬 5. Reviews & Community Discussions
A social layer for:
- User reviews and ratings
- Critiques and discussion threads
- Encouraging engagement and repeat visits

### 🎥 6. Integrated Streaming & Playback
Future versions will support native movie playback for licensed content, bringing MyFlix closer to a full streaming experience.

---

## 💡 Why It Stands Out

- **Rich domain modeling:** Many-to-many relationships for actors and directors, per-user watchlists, and poster uploads.
- **Personalization at the core:** Every user gets their own curated experience.
- **Scalable architecture:** Built on Django 5, ready for APIs, ML integrations, and real-time features.
- **Immersive UX:** Bootstrap 5 + custom CSS, modals for trailer playback, and responsive design.

---

## 🧩 Tech Foundation

- **Framework:** Django 5.2 (Python 3.12)
- **Database:** MongoDB 7 (`django-mongodb-backend` with native `ObjectId` keys)
- **Object Storage:** MinIO (S3-compatible via `django-storages` & `boto3`)
- **Message Broker & Async Workers:** RabbitMQ 3 + Celery (async activity logging & Pillow poster optimization)
- **Frontend:** Bootstrap 5 + custom CSS + WhiteNoise static serving
- **Containerization:** Docker & Docker Compose (`web`, `worker`, `mongodb`, `rabbitmq`, `minio`)

---

## 🔧 Quick Start (Docker)

```bash
cp .env.example .env
docker compose up --build -d
```

Services & Dashboards:
- **MyFlix Web App:** http://127.0.0.1:8000
- **Health Check:** http://127.0.0.1:8000/health/
- **MinIO Console:** http://127.0.0.1:9005 (`minioadmin` / `minioadmin`)
- **RabbitMQ Management:** http://127.0.0.1:15674 (`myflix` / `myflix`)

Create a superuser & run tests inside Docker:
```bash
docker compose exec web python manage.py createsuperuser
docker compose exec web python manage.py test -v 2
```

---

## 📈 The Road Ahead

MyFlix is positioned to become a **personalized, AI-enhanced entertainment ecosystem** — one that:
- Understands users’ tastes and moods
- Curates content intelligently
- Connects fans to actors, directors, and communities
- Provides news, reviews, and recommendations in one seamless platform

This is more than a movie catalog — it’s the future of **interactive, data-driven streaming experiences**.
