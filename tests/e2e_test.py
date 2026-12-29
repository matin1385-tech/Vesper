"""End-to-end verification for Vesper v3.0:
React/Nginx (:8000) -> Rust Axum API -> MongoDB + MinIO (Presigned HLS) + RabbitMQ (DLX/DLQ) -> Python FFmpeg & AI Worker.
"""

import json
import time
import urllib.error
import urllib.request
import uuid

BASE = "http://127.0.0.1:8000"


def req(method: str, path: str, body=None, token: str | None = None, req_id: str | None = None):
    headers = {}
    if req_id:
        headers["X-Request-ID"] = req_id
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    else:
        data = None
    if token:
        headers["Authorization"] = f"Bearer {token}"

    request = urllib.request.Request(f"{BASE}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            parsed = json.loads(raw) if raw.startswith(("{", "[")) else raw
            return resp.status, parsed, resp.headers
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = raw
        return e.code, parsed, e.headers


def main():
    # 1. Health & X-Request-ID propagation
    trace_id = f"e2e-trace-{uuid.uuid4().hex[:8]}"
    status, health, hdrs = req("GET", "/api/health", req_id=trace_id)
    assert status == 200, f"Health failed: {status} {health}"
    assert health["mongodb"] and health["rabbitmq"] and health["minio"], health
    assert hdrs.get("x-request-id") == trace_id, f"Missing echoed X-Request-ID: {hdrs}"
    print("[PASS] 1. /api/health (MongoDB + RabbitMQ DLQ + MinIO) & X-Request-ID echo")

    # 2. Frontend React SPA served
    status, html, _ = req("GET", "/")
    assert status == 200 and "Vesper" in html
    print("[PASS] 2. Frontend React SPA served at /")

    # 3. Movies & Series filtering + sorting
    status, all_titles, _ = req("GET", "/api/movies")
    assert status == 200 and len(all_titles) >= 25
    status, series_only, _ = req("GET", "/api/movies?media_type=series&sort=rating")
    assert status == 200 and len(series_only) >= 3
    status, scifi_high, _ = req("GET", "/api/movies?genre=Sci-Fi&rating_min=8.5")
    assert status == 200 and len(scifi_high) >= 2
    print(f"[PASS] 3. Catalog filters & sorting ({len(all_titles)} total, {len(series_only)} series, {len(scifi_high)} top Sci-Fi)")

    # 4. Series episodes check (/api/movies/breaking-bad)
    status, bb, _ = req("GET", "/api/movies/breaking-bad")
    assert status == 200 and bb["media_type"] == "series"
    assert bb["episodes"] and len(bb["episodes"]) >= 5
    print(f"[PASS] 4. Series & Seasons/Episodes (/api/movies/breaking-bad -> {len(bb['episodes'])} episodes)")

    # 5. MinIO Presigned HLS URL & <500KB 5s preview clip (served directly from MinIO!)
    status, pb, _ = req("GET", "/api/stream/playback/interstellar")
    assert status == 200 and pb["hls_url"] and pb["preview_clip_url"], pb
    assert "X-Amz-Signature=" in pb["hls_url"], "HLS URL must be a short-lived MinIO Presigned URL"
    with urllib.request.urlopen(pb["hls_url"], timeout=10) as m3u8_resp:
        m3u8_text = m3u8_resp.read().decode("utf-8")
        assert m3u8_resp.status == 200 and "#EXTM3U" in m3u8_text and "720p/index.m3u8" in m3u8_text
    with urllib.request.urlopen(pb["preview_clip_url"], timeout=10) as clip_resp:
        clip_bytes = clip_resp.read()
        assert clip_resp.status == 200 and 1000 < len(clip_bytes) < 500_000, f"Preview size: {len(clip_bytes)}"
    print(f"[PASS] 5. MinIO Presigned Multi-Bitrate HLS + <500KB 5s Preview Clip ({len(clip_bytes)} bytes)")

    # 6. Auth + Preferences + X-Request-ID correlation
    suffix = uuid.uuid4().hex[:8]
    username = f"v3_{suffix}"
    email = f"v3_{suffix}@vesper.test"
    password = "TwilightPassword123!"
    reg_trace = f"reg-{suffix}"

    status, auth, _ = req(
        "POST",
        "/api/auth/register",
        {"username": username, "email": email, "password": password, "password_confirm": password},
        req_id=reg_trace,
    )
    assert status == 201 and auth.get("token"), f"Register failed: {status} {auth}"
    token = auth["token"]

    status, prefs, _ = req(
        "PATCH",
        "/api/auth/preferences",
        {"low_motion": True, "lang": "fa"},
        token=token,
    )
    assert status == 200 and prefs["low_motion"] is True and prefs["lang"] == "fa"
    print("[PASS] 6. JWT/Argon2 Auth & User Preferences (low_motion + RTL/lang)")

    # 7. Watchlist + Reviews
    interstellar = next(m for m in all_titles if m["slug"] == "interstellar")
    status, add_wl, _ = req("POST", f"/api/watchlist/{interstellar['id']}", token=token)
    assert status == 200 and add_wl["saved"] is True
    status, rev, _ = req(
        "POST",
        "/api/movies/interstellar/reviews",
        {"rating": 10, "body": "Masterpiece after dusk."},
        token=token,
    )
    assert status in (200, 201) and rev["rating"] == 10
    status, revs, _ = req("GET", "/api/movies/interstellar/reviews")
    assert status == 200 and any(r["username"] == username for r in revs)
    print("[PASS] 7. Watchlist & Community Reviews")

    # 8. Watch Progress -> RabbitMQ -> Python Batch Worker -> Continue Watching
    status, wp, _ = req(
        "POST",
        "/api/watch-progress",
        {"movie_id": interstellar["id"], "position_sec": 1245, "duration_sec": 8400},
        token=token,
    )
    assert status == 202 and wp["queued"] is True

    cw_items = []
    for _ in range(15):
        status, cw_items, _ = req("GET", "/api/watch-progress/continue", token=token)
        if status == 200 and any(i["movie"]["slug"] == "interstellar" for i in cw_items):
            break
        time.sleep(0.5)
    assert any(i["movie"]["slug"] == "interstellar" for i in cw_items), f"Continue Watching missing: {cw_items}"
    print("[PASS] 8. Watch Progress heartbeat -> RabbitMQ -> Batch Worker -> Continue Watching")

    # 9. Streaming Film Assistant SSE (EN & FA)
    sse_req = urllib.request.Request(
        f"{BASE}/api/assistant/stream",
        data=json.dumps({"query": "یه فیلم علمی تخیلی و فضایی"}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(sse_req, timeout=20) as sse_resp:
        sse_body = sse_resp.read().decode("utf-8")
        assert "event: token" in sse_body and "event: movies" in sse_body and "event: done" in sse_body
    print("[PASS] 9. Film Assistant SSE Streaming (event: token + movies + done)")

    # 10. End-to-end X-Request-ID correlation in MongoDB activity_logs
    matched_log = False
    for _ in range(15):
        status, logs, _ = req("GET", "/api/activity")
        if status == 200 and any(l.get("request_id") == reg_trace for l in logs):
            matched_log = True
            break
        time.sleep(0.5)
    assert matched_log, f"X-Request-ID '{reg_trace}' not found in activity_logs"
    print(f"[PASS] 10. End-to-end X-Request-ID correlation verified across Rust -> RabbitMQ -> Python -> MongoDB ({reg_trace})")

    # 11. Free Catalog Importer sources discovery (TVmaze, KinoCheck, Internet Archive, optional TMDB)
    status, imp_sources, _ = req("GET", "/api/import/sources")
    assert status == 200 and "sources" in imp_sources, f"Importer sources failed: {status} {imp_sources}"
    src_ids = {s["id"] for s in imp_sources["sources"]}
    assert {"tvmaze", "kinocheck", "archive", "tmdb"}.issubset(src_ids), src_ids
    print(f"[PASS] 11. Free Catalog Importer sources ready ({', '.join(sorted(src_ids))})")

    # 12. Live Keyless Global Catalog (Cinemeta — zero MongoDB writes)
    count_before = len(all_titles)
    status, disc, _ = req("GET", "/api/discover?media_type=movie&feed=top&limit=12")
    assert status == 200 and disc.get("source") == "cinemeta" and len(disc.get("items", [])) >= 10, disc
    sample_live = disc["items"][0]
    assert sample_live["slug"].startswith("cm-movie-") and sample_live.get("poster_url"), sample_live

    status, live_meta, _ = req("GET", "/api/movies/cm-movie-tt0816692")
    assert status == 200 and live_meta["title"] == "Interstellar" and live_meta.get("trailer_url"), live_meta
    status, live_pb, _ = req("GET", "/api/stream/playback/cm-movie-tt0816692")
    assert status == 200 and live_pb.get("trailer_url"), live_pb

    status, after_titles, _ = req("GET", "/api/movies")
    assert status == 200 and len(after_titles) == count_before, "Live discover must not write to MongoDB"
    print(f"[PASS] 12. Live Cinemeta Global Catalog ({len(disc['items'])} live movies, 0 DB writes, full meta & trailer)")

    print("\nALL 12 VESPER v3.0 END-TO-END CHECKS PASSED!")


if __name__ == "__main__":
    main()
