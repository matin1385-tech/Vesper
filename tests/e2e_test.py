"""End-to-end integration tests for the full Shafaq stack:
React/Nginx (:8000) -> Rust Axum API -> MongoDB + MinIO + RabbitMQ -> Python Worker/Recommender.
"""

import json
import time
import urllib.error
import urllib.request
import uuid

BASE = "http://127.0.0.1:8000"


def req(method: str, path: str, body=None, token: str | None = None):
    headers = {}
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(f"{BASE}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=15) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw.startswith(("{", "[")) else raw
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = raw
        return e.code, parsed


def main():
    # 1. Health check (Rust API -> MongoDB + RabbitMQ + MinIO)
    status, health = req("GET", "/api/health")
    assert status == 200, f"Health failed: {status} {health}"
    assert health["mongodb"] is True, f"MongoDB unhealthy: {health}"
    assert health["rabbitmq"] is True, f"RabbitMQ unhealthy: {health}"
    assert health["minio"] is True, f"MinIO unhealthy: {health}"
    print("[PASS] 1. /api/health (MongoDB + RabbitMQ + MinIO all healthy)")

    # 2. Frontend HTML served by Nginx
    status, html = req("GET", "/")
    assert status == 200 and "Shafaq" in html, "Frontend HTML missing Shafaq title"
    print("[PASS] 2. Frontend React SPA served at /")

    # 3. Movies seeded in MongoDB + Posters live in MinIO
    status, movies = req("GET", "/api/movies")
    assert status == 200 and len(movies) == 25, f"Expected 25 movies, got {len(movies)}"
    sample = movies[0]
    assert sample["poster_url"], "Sample movie missing MinIO poster_url"
    with urllib.request.urlopen(sample["poster_url"], timeout=10) as p_resp:
        assert p_resp.status == 200 and len(p_resp.read()) > 1000
    print(f"[PASS] 3. /api/movies (25 films) + MinIO poster HTTP 200 ({sample['poster_url']})")

    # 4. Movie detail & invalid ObjectId 404
    status, detail = req("GET", f"/api/movies/{sample['id']}")
    assert status == 200 and detail["title"] == sample["title"]
    status_bad, _ = req("GET", "/api/movies/invalid-object-id")
    assert status_bad == 404
    print("[PASS] 4. /api/movies/:id & invalid ObjectId -> 404")

    # 5. Film news seeded & linked to real movies
    status, news = req("GET", "/api/news")
    assert status == 200 and len(news) >= 6
    assert any(n["movie_id"] for n in news), "News should link to real movie IDs"
    print(f"[PASS] 5. /api/news ({len(news)} curated stories linked to MongoDB movies)")

    # 6. Register, duplicate email rejection, login, /me
    suffix = uuid.uuid4().hex[:8]
    username = f"e2e_{suffix}"
    email = f"e2e_{suffix}@shafaq.test"
    password = "DuskPassword123!"

    status, auth = req(
        "POST",
        "/api/auth/register",
        {"username": username, "email": email, "password": password, "password_confirm": password},
    )
    assert status == 201 and auth.get("token"), f"Register failed: {status} {auth}"
    token = auth["token"]

    status_dup, _ = req(
        "POST",
        "/api/auth/register",
        {
            "username": f"other_{suffix}",
            "email": email.upper(),
            "password": password,
            "password_confirm": password,
        },
    )
    assert status_dup == 409, f"Expected 409 on duplicate email, got {status_dup}"

    status_login, login_res = req("POST", "/api/auth/login", {"username": username, "password": password})
    assert status_login == 200 and login_res.get("token")
    status_me, me = req("GET", "/api/auth/me", token=token)
    assert status_me == 200 and me["username"] == username
    print("[PASS] 6. JWT Auth (register, duplicate email 409, Argon2 login, /api/auth/me)")

    # 7. Watchlist add / get / remove
    status, add_res = req("POST", f"/api/watchlist/{sample['id']}", token=token)
    assert status == 200 and add_res["saved"] is True
    status, wl = req("GET", "/api/watchlist", token=token)
    assert status == 200 and any(m["id"] == sample["id"] for m in wl)
    status, rem_res = req("DELETE", f"/api/watchlist/{sample['id']}", token=token)
    assert status == 200 and rem_res["removed"] is True
    print("[PASS] 7. Watchlist add, list, and remove")

    # 8. Bilingual Film Assistant Recommender (Rust -> Python FastAPI -> MongoDB)
    status_en, rec_en = req("POST", "/api/recommend", {"query": "dark mind-bending sci-fi"})
    assert status_en == 200 and len(rec_en["movies"]) > 0
    status_fa, rec_fa = req("POST", "/api/recommend", {"query": "یه فیلم علمی تخیلی و فضایی میخوام"})
    assert status_fa == 200 and len(rec_fa["movies"]) > 0
    print(
        f"[PASS] 8. Bilingual Recommender (EN: {[m['title'] for m in rec_en['movies']]}, "
        f"FA: {[m['title'] for m in rec_fa['movies']]})"
    )

    # 9. Verify RabbitMQ -> Python Worker -> MongoDB activity_logs
    found_events = set()
    for _ in range(15):
        status, logs = req("GET", "/api/activity")
        assert status == 200
        found_events = {entry["event_type"] for entry in logs if entry["username"] == username}
        if {"USER_REGISTERED", "WATCHLIST_ADDED", "WATCHLIST_REMOVED"}.issubset(found_events):
            break
        time.sleep(0.5)
    assert {"USER_REGISTERED", "WATCHLIST_ADDED", "WATCHLIST_REMOVED"}.issubset(
        found_events
    ), f"Expected all 3 RabbitMQ events, found: {found_events}"
    print("[PASS] 9. RabbitMQ -> Python Worker -> MongoDB activity_logs verified end-to-end!")
    print("\nALL 9 END-TO-END CHECKS PASSED!")


if __name__ == "__main__":
    main()
