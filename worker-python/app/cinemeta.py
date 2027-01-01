"""Live On-Demand Movie & Series Discovery via Stremio Cinemeta (Keyless, Zero DB Writes).

Fetches lightweight JSON metadata (titles, synopses, IMDb ratings, cast, directors,
official CDN posters/backdrops, YouTube trailers, and series episodes) on demand with
an in-memory TTL cache so browsing thousands of films uses minimal bandwidth and
zero MongoDB/MinIO storage.
"""

import asyncio
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote

import httpx
from pymongo import UpdateOne
from pymongo.database import Database

from . import config
from .transcoder import get_s3_client

logger = logging.getLogger("vesper.cinemeta")

MIRROR_GENRES = (
    "Action",
    "Sci-Fi",
    "Drama",
    "Thriller",
    "Comedy",
    "Horror",
    "Animation",
    "Crime",
    "Adventure",
    "Fantasy",
)

CATALOG_BASE = "https://cinemeta-catalogs.strem.io/top/catalog"
META_BASE = "https://v3-cinemeta.strem.io"
CACHE_TTL_SEC = 600.0  # 10 minutes in-memory cache
CACHE_MAX_ITEMS = 250

_cache: dict[str, tuple[float, Any]] = {}


def _cache_get(key: str) -> Any | None:
    entry = _cache.get(key)
    if not entry:
        return None
    ts, val = entry
    if time.monotonic() - ts > CACHE_TTL_SEC:
        _cache.pop(key, None)
        return None
    return val


def _cache_set(key: str, val: Any) -> None:
    if len(_cache) >= CACHE_MAX_ITEMS:
        oldest = min(_cache.items(), key=lambda kv: kv[1][0])[0]
        _cache.pop(oldest, None)
    _cache[key] = (time.monotonic(), val)


def _parse_year(raw: Any) -> int:
    if isinstance(raw, int) and 1888 <= raw <= 2100:
        return raw
    if isinstance(raw, str):
        m = re.search(r"(19\d{2}|20\d{2})", raw)
        if m:
            return int(m.group(1))
    return 2024


def _parse_rating(raw: Any) -> float | None:
    if raw is None or raw == "":
        return None
    try:
        val = float(raw)
        return round(val, 1) if 0.0 < val <= 10.0 else None
    except (TypeError, ValueError):
        return None


def _parse_runtime_sec(raw: Any, media_type: str) -> int:
    if isinstance(raw, int) and raw > 0:
        return raw * 60
    if isinstance(raw, str):
        m = re.search(r"(\d+)", raw)
        if m:
            mins = int(m.group(1))
            if mins > 0:
                return mins * 60
    return 2700 if media_type == "series" else 6900


def _extract_trailer_url(meta: dict[str, Any]) -> str | None:
    trailers = meta.get("trailers")
    if isinstance(trailers, list):
        # Prefer explicit "Trailer" entries first
        for preferred in ("Trailer", "Teaser", None):
            for t in trailers:
                if not isinstance(t, dict):
                    continue
                src = (t.get("source") or "").strip()
                if not src:
                    continue
                if preferred is None or t.get("type") == preferred:
                    if src.startswith("http"):
                        return src
                    return f"https://www.youtube.com/watch?v={src}"
    streams = meta.get("trailerStreams")
    if isinstance(streams, list):
        for s in streams:
            if isinstance(s, dict) and s.get("ytId"):
                return f"https://www.youtube.com/watch?v={s['ytId']}"
    return None


def _normalize_item(meta: dict[str, Any], default_type: str = "movie", include_episodes: bool = False) -> dict[str, Any] | None:
    imdb_id = str(meta.get("imdb_id") or meta.get("id") or "").strip()
    title = str(meta.get("name") or "").strip()
    if not imdb_id or not title:
        return None

    mtype = "series" if (meta.get("type") or default_type) == "series" else "movie"
    slug = f"cm-{mtype}-{imdb_id}"

    genres_raw = meta.get("genres") or meta.get("genre") or []
    genres = [str(g).strip() for g in genres_raw if str(g).strip()][:5] or ["Cinema"]

    cast_raw = meta.get("cast") or []
    actors = [str(a).strip() for a in cast_raw if str(a).strip()][:8]

    dir_raw = meta.get("director") or []
    if isinstance(dir_raw, str):
        directors = [d.strip() for d in dir_raw.split(",") if d.strip()][:4]
    elif isinstance(dir_raw, list):
        directors = [str(d).strip() for d in dir_raw if str(d).strip()][:4]
    else:
        directors = []

    poster_url = meta.get("poster") or f"https://images.metahub.space/poster/medium/{imdb_id}/img"
    backdrop_url = meta.get("background") or poster_url
    duration_sec = _parse_runtime_sec(meta.get("runtime"), mtype)

    episodes = None
    seasons_count = 0
    if mtype == "series":
        raw_videos = meta.get("videos") or []
        if isinstance(raw_videos, list) and raw_videos:
            seasons_set = {
                int(v.get("season"))
                for v in raw_videos
                if isinstance(v, dict) and isinstance(v.get("season"), int) and v.get("season", 0) > 0
            }
            seasons_count = len(seasons_set) or 1
            if include_episodes:
                episodes = []
                for idx, v in enumerate(raw_videos):
                    if not isinstance(v, dict):
                        continue
                    raw_s = v.get("season")
                    if raw_s is None:
                        continue
                    try:
                        s_num = int(raw_s)
                    except (TypeError, ValueError):
                        continue
                    if s_num <= 0:
                        continue
                    raw_e = v.get("episode") if v.get("episode") is not None else v.get("number")
                    try:
                        e_num = int(raw_e) if raw_e is not None else (idx + 1)
                    except (TypeError, ValueError):
                        e_num = idx + 1
                    if e_num <= 0:
                        continue
                    episodes.append(
                        {
                            "id": str(v.get("id") or f"{imdb_id}:{s_num}:{e_num}"),
                            "movie_id": imdb_id,
                            "season_number": s_num,
                            "episode_number": e_num,
                            "title": str(v.get("name") or v.get("title") or f"Episode {e_num}").strip(),
                            "description": str(v.get("overview") or v.get("description") or "").strip(),
                            "duration_sec": duration_sec,
                            "still_url": v.get("thumbnail") or backdrop_url,
                            "preview_clip_url": None,
                            "media_status": "ready",
                            "has_hls": False,
                        }
                    )
                episodes.sort(key=lambda ep: (ep["season_number"], ep["episode_number"]))
        else:
            seasons_count = 1

    return {
        "id": slug,
        "slug": slug,
        "title": title,
        "media_type": mtype,
        "description": str(meta.get("description") or f"{title} — Live catalog via Cinemeta.").strip(),
        "release_year": _parse_year(meta.get("releaseInfo") or meta.get("year")),
        "genres": genres,
        "rating": _parse_rating(meta.get("imdbRating")),
        "duration_sec": duration_sec,
        "poster_url": poster_url,
        "backdrop_url": backdrop_url,
        "trailer_url": _extract_trailer_url(meta),
        "preview_clip_url": None,
        "media_status": "ready",
        "has_hls": False,
        "actors": actors,
        "directors": directors,
        "seasons_count": seasons_count,
        "featured": False,
        "in_watchlist": False,
        "episodes": episodes,
    }


async def fetch_discover_catalog(
    media_type: str = "all",
    feed: str = "top",
    genre: str | None = None,
    search: str | None = None,
    skip: int = 0,
    limit: int = 50,
) -> dict[str, Any]:
    if media_type == "all":
        movie_res, series_res = await asyncio.gather(
            fetch_discover_catalog("movie", feed, genre, search, skip, limit),
            fetch_discover_catalog("series", feed, genre, search, skip, limit),
        )
        m_items = movie_res.get("items", [])
        s_items = series_res.get("items", [])
        # Interleave movies and series so both appear richly across the catalog
        merged: list[dict[str, Any]] = []
        max_len = max(len(m_items), len(s_items))
        for i in range(max_len):
            if i < len(m_items):
                merged.append(m_items[i])
            if i < len(s_items):
                merged.append(s_items[i])
        return {
            "source": "cinemeta",
            "media_type": "all",
            "feed": movie_res["feed"],
            "genre": movie_res["genre"],
            "search": movie_res["search"],
            "skip": movie_res["skip"],
            "count": len(merged),
            "has_more": bool(movie_res.get("has_more") or series_res.get("has_more")),
            "cached": bool(movie_res.get("cached") and series_res.get("cached")),
            "items": merged,
        }

    mtype = "series" if media_type == "series" else "movie"
    safe_feed = feed if feed in ("top", "imdbRating", "year") else "top"
    clean_genre = (genre or "").strip()
    if clean_genre.lower() in ("", "all"):
        clean_genre = ""
    clean_search = (search or "").strip()
    safe_skip = max(0, skip)
    safe_limit = max(1, min(limit, 100))

    if clean_search:
        url = f"{META_BASE}/catalog/{mtype}/top/search={quote(clean_search)}.json"
    else:
        extras: list[str] = []
        if clean_genre:
            extras.append(f"genre={quote(clean_genre)}")
        if safe_skip > 0:
            extras.append(f"skip={safe_skip}")
        if extras:
            url = f"{CATALOG_BASE}/{mtype}/{safe_feed}/{'&'.join(extras)}.json"
        else:
            url = f"{CATALOG_BASE}/{mtype}/{safe_feed}.json"

    cache_key = f"cat:{url}"
    raw_metas = _cache_get(cache_key)
    cached = raw_metas is not None

    if raw_metas is None:
        async with httpx.AsyncClient(
            headers={"User-Agent": "VesperStreamingPlatform/3.0"},
            follow_redirects=True,
            timeout=15.0,
        ) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            payload = resp.json()
            raw_metas = payload.get("metas") if isinstance(payload, dict) else []
            if not isinstance(raw_metas, list):
                raw_metas = []
            _cache_set(cache_key, raw_metas)

    items: list[dict[str, Any]] = []
    for raw in raw_metas[:safe_limit]:
        if isinstance(raw, dict):
            norm = _normalize_item(raw, default_type=mtype, include_episodes=False)
            if norm:
                items.append(norm)

    return {
        "source": "cinemeta",
        "media_type": mtype,
        "feed": safe_feed,
        "genre": clean_genre or None,
        "search": clean_search or None,
        "skip": safe_skip,
        "count": len(items),
        "has_more": (not clean_search) and len(raw_metas) >= 20,
        "cached": cached,
        "items": items,
    }


async def fetch_discover_meta(media_type: str, imdb_id: str) -> dict[str, Any] | None:
    mtype = "series" if media_type == "series" else "movie"
    clean_id = imdb_id.strip()
    if not clean_id:
        return None

    url = f"{META_BASE}/meta/{mtype}/{quote(clean_id)}.json"
    cache_key = f"meta:{url}"
    cached_val = _cache_get(cache_key)
    if cached_val is not None:
        return cached_val

    async with httpx.AsyncClient(
        headers={"User-Agent": "VesperStreamingPlatform/3.0"},
        follow_redirects=True,
        timeout=15.0,
    ) as client:
        resp = await client.get(url)
        if resp.status_code == 404:
            return None
        resp.raise_for_status()
        payload = resp.json()
        meta = payload.get("meta") if isinstance(payload, dict) else None
        if not isinstance(meta, dict):
            return None
        norm = _normalize_item(meta, default_type=mtype, include_episodes=True)
        if norm:
            _cache_set(cache_key, norm)
        return norm


async def sync_cinemeta_to_mongodb(
    db: Database,
    max_skip: int = 450,
    include_genres: bool = True,
) -> dict[str, int]:
    """Fast metadata sync from Cinemeta directly into MongoDB (~2,100+ titles across feeds & genres).

    Preserves any already-cached local MinIO poster_key (`posters/...`) and protected HLS/episode titles.
    """
    urls: list[tuple[str, str]] = []
    for mtype in ("movie", "series"):
        for feed in ("top", "imdbRating", "year"):
            for skip in range(0, max_skip + 1, 50):
                suffix = f"/skip={skip}.json" if skip > 0 else ".json"
                urls.append((mtype, f"{CATALOG_BASE}/{mtype}/{feed}{suffix}"))
        if include_genres:
            for g in MIRROR_GENRES:
                urls.append((mtype, f"{CATALOG_BASE}/{mtype}/top/genre={quote(g)}.json"))

    sem = asyncio.Semaphore(16)
    async with httpx.AsyncClient(
        headers={"User-Agent": "VesperStreamingPlatform/3.0"},
        follow_redirects=True,
        timeout=20.0,
    ) as client:
        async def _fetch(mtype: str, u: str) -> tuple[str, list[dict[str, Any]]]:
            async with sem:
                try:
                    r = await client.get(u)
                    if r.status_code == 200:
                        payload = r.json()
                        metas = payload.get("metas") if isinstance(payload, dict) else []
                        if isinstance(metas, list):
                            return mtype, metas
                except Exception as exc:
                    logger.warning("Cinemeta batch fetch skipped (%s): %s", u, exc)
                return mtype, []

        batches = await asyncio.gather(*(_fetch(m, u) for m, u in urls))

    # Preserve existing core slugs that have local HLS streams or seeded episodes (e.g. interstellar, breaking-bad)
    protected_by_title: dict[str, str] = {}
    for doc in db["movies"].find(
        {"$or": [{"hls_master_key": {"$ne": None}}, {"slug": "breaking-bad"}]},
        {"slug": 1, "title": 1},
    ):
        if doc.get("title") and doc.get("slug"):
            protected_by_title[doc["title"].strip().lower()] = doc["slug"]

    # Track slugs that already have a locally cached MinIO poster so we don't overwrite them with external URLs
    local_poster_slugs: set[str] = set()
    for doc in db["movies"].find(
        {"poster_key": {"$regex": "^posters/"}},
        {"slug": 1},
    ):
        if doc.get("slug"):
            local_poster_slugs.add(doc["slug"])

    protected_slugs = list(protected_by_title.values())
    db["movies"].delete_many(
        {
            "source": {"$ne": "cinemeta"},
            "slug": {"$nin": protected_slugs},
        }
    )

    now = datetime.now(timezone.utc)
    seen_keys: set[tuple[str, str]] = set()
    ops: list[UpdateOne] = []
    movies_count = 0
    series_count = 0

    for mtype, metas in batches:
        for raw in metas:
            if not isinstance(raw, dict):
                continue
            norm = _normalize_item(raw, default_type=mtype, include_episodes=False)
            if not norm:
                continue
            dedup_key = (norm["media_type"], norm["title"].strip().lower())
            if dedup_key in seen_keys:
                continue
            seen_keys.add(dedup_key)

            target_slug = protected_by_title.get(norm["title"].strip().lower(), norm["slug"])
            is_protected = target_slug in protected_slugs

            if norm["media_type"] == "movie":
                movies_count += 1
            else:
                series_count += 1

            set_fields: dict[str, Any] = {
                "title": norm["title"],
                "media_type": norm["media_type"],
                "description": norm["description"],
                "release_year": norm["release_year"],
                "genres": norm["genres"],
                "rating": norm["rating"],
                "duration_sec": norm["duration_sec"],
                "poster_key": norm["poster_url"],
                "backdrop_key": norm["backdrop_url"],
                "trailer_url": norm["trailer_url"],
                "actors": norm["actors"],
                "directors": norm["directors"],
                "seasons_count": norm["seasons_count"],
                "imdb_id": str(raw.get("imdb_id") or raw.get("id") or "").strip() or None,
                "source": "cinemeta",
                "updated_at": now,
            }
            set_on_insert: dict[str, Any] = {
                "slug": target_slug,
                "raw_video_key": None,
                "hls_master_key": None,
                "hls_key_hex": None,
                "preview_clip_key": None,
                "media_status": "ready",
                "transcode_job_id": None,
                "featured": False,
                "created_at": now,
            }
            if is_protected or target_slug in local_poster_slugs:
                set_fields.pop("poster_key", None)
            if is_protected:
                set_fields.pop("backdrop_key", None)

            ops.append(
                UpdateOne(
                    {"slug": target_slug},
                    {"$set": set_fields, "$setOnInsert": set_on_insert},
                    upsert=True,
                )
            )

    if ops:
        db["movies"].bulk_write(ops, ordered=False)

    if db["movies"].count_documents({"featured": True}) == 0:
        top_doc = db["movies"].find_one(
            {"media_type": "movie", "backdrop_key": {"$ne": None}},
            sort=[("rating", -1), ("release_year", -1)],
        )
        if top_doc:
            db["movies"].update_one({"_id": top_doc["_id"]}, {"$set": {"featured": True}})

    logger.info(
        "Synced %d Cinemeta titles (%d movies, %d series) directly into MongoDB.",
        len(ops),
        movies_count,
        series_count,
    )
    return {"total": len(ops), "movies": movies_count, "series": series_count}


async def cache_cinemeta_posters_to_minio(db: Database, concurrency: int = 24) -> dict[str, Any]:
    """Downloads compact ~20KB small posters for all external-URL titles into local MinIO
    and updates MongoDB `poster_key` to `posters/cm-<slug>.jpg` so every card loads in ~1ms locally.
    """
    s3 = get_s3_client()
    existing_keys: set[str] = set()
    paginator = s3.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=config.MINIO_BUCKET_NAME, Prefix="posters/cm-"):
        for obj in page.get("Contents", []):
            existing_keys.add(obj["Key"])

    docs = list(
        db["movies"].find(
            {"poster_key": {"$regex": "^https?://"}},
            {"_id": 1, "slug": 1, "poster_key": 1},
        )
    )
    if not docs:
        return {"pending": 0, "cached": 0, "reused": 0, "failed": 0, "bytes": 0}

    sem = asyncio.Semaphore(concurrency)
    cached = 0
    reused = 0
    failed = 0
    total_bytes = 0
    db_ops: list[UpdateOne] = []

    async with httpx.AsyncClient(
        headers={"User-Agent": "VesperStreamingPlatform/3.0"},
        follow_redirects=True,
        timeout=15.0,
    ) as client:
        async def _process(doc: dict[str, Any]) -> None:
            nonlocal cached, reused, failed, total_bytes
            slug = doc["slug"]
            s3_key = f"posters/cm-{slug}.jpg"
            if s3_key in existing_keys:
                reused += 1
                db_ops.append(UpdateOne({"_id": doc["_id"]}, {"$set": {"poster_key": s3_key}}))
                return

            raw_url = str(doc["poster_key"]).replace("/poster/medium/", "/poster/small/")
            async with sem:
                for attempt in range(2):
                    try:
                        r = await client.get(raw_url)
                        if r.status_code == 200 and len(r.content) > 512:
                            content = r.content
                            ctype = r.headers.get("content-type", "image/jpeg").split(";")[0].strip() or "image/jpeg"
                            await asyncio.to_thread(
                                s3.put_object,
                                Bucket=config.MINIO_BUCKET_NAME,
                                Key=s3_key,
                                Body=content,
                                ContentType=ctype,
                            )
                            total_bytes += len(content)
                            cached += 1
                            db_ops.append(UpdateOne({"_id": doc["_id"]}, {"$set": {"poster_key": s3_key}}))
                            return
                    except Exception:
                        if attempt == 0:
                            await asyncio.sleep(0.4)
                failed += 1

        await asyncio.gather(*(_process(d) for d in docs))

    if db_ops:
        db["movies"].bulk_write(db_ops, ordered=False)

    logger.info(
        "Cached %d posters (%d reused, %d failed, %.2f MB) into local MinIO.",
        cached,
        reused,
        failed,
        total_bytes / (1024 * 1024),
    )
    return {
        "pending": len(docs),
        "cached": cached,
        "reused": reused,
        "failed": failed,
        "mb": round(total_bytes / (1024 * 1024), 2),
    }


GENRE_STORY_NOTES: dict[str, str] = {
    "Drama": "emotionally resonant character arcs, human conflict, and layered dramatic tension",
    "Crime": "high-stakes criminal underworlds, moral ambiguity, investigations, and gritty realism",
    "Thriller": "relentless suspense, psychological pressure, sharp twists, and edge-of-your-seat pacing",
    "Sci-Fi": "imaginative futuristic world-building, speculative science, and thought-provoking philosophical dilemmas",
    "Action": "kinetic set pieces, tactical choreography, high-energy confrontations, and heroic momentum",
    "Adventure": "sweeping journeys, uncharted worlds, discovery, and high-spirited escapism",
    "Comedy": "witty dialogue, sharp comedic timing, memorable ensemble chemistry, and lighthearted charm",
    "Mystery": "intricate puzzles, hidden motives, clues unfolding layer by layer, and investigative intrigue",
    "Fantasy": "mythic lore, magical realms, epic quests, and atmospheric world design",
    "Horror": "creeping dread, eerie atmosphere, psychological terror, and chilling surprises",
    "Animation": "expressive visual artistry, imaginative storytelling, and crafted world-building for all ages",
    "Romance": "intimate emotional chemistry, heartfelt turning points, and character-driven relationships",
    "War": "visceral battlefield realism, brotherhood under fire, sacrifice, and historical weight",
    "History": "authentic period detail, pivotal real-world eras, and sweeping historical perspective",
    "Biography": "an intimate portrait of real-life ambition, struggle, and defining turning points",
    "Documentary": "in-depth real-world investigation, compelling firsthand perspectives, and eye-opening insights",
    "Family": "warmth, accessible adventure, humor, and meaningful lessons shared across generations",
}


def build_rich_description(doc: dict[str, Any]) -> str:
    """Expands a short 1-sentence blurb into a rich, multi-paragraph synopsis & thematic profile
    tailored for detailed browsing and TF-IDF/AI recommendation matching.
    """
    base = str(doc.get("description") or "").strip()
    if len(base) >= 420:
        return base

    title = str(doc.get("title") or "This title").strip()
    mtype = "series" if doc.get("media_type") == "series" else "movie"
    year = doc.get("release_year") or 2024
    rating = doc.get("rating")
    genres = [str(g).strip() for g in (doc.get("genres") or []) if str(g).strip()]
    actors = [str(a).strip() for a in (doc.get("actors") or []) if str(a).strip()]
    directors = [str(d).strip() for d in (doc.get("directors") or []) if str(d).strip()]
    seasons = int(doc.get("seasons_count") or 0)
    duration_min = int((doc.get("duration_sec") or (2700 if mtype == "series" else 6900)) // 60)

    if not base or base.endswith("via Cinemeta."):
        genre_label = ", ".join(genres[:3]) if genres else "cinema"
        base = f"{title} ({year}) is a {genre_label} {mtype} that blends compelling storytelling with memorable performances."

    # Paragraph 2: Atmosphere, narrative craft, cast/directors & format
    theme_phrases = [GENRE_STORY_NOTES[g] for g in genres if g in GENRE_STORY_NOTES][:3]
    if theme_phrases:
        themes_text = "; ".join(theme_phrases)
    else:
        themes_text = "immersive storytelling, memorable character development, and distinct cinematic atmosphere"

    p2_parts: list[str] = []
    if mtype == "series":
        season_phrase = f"spanning {seasons} season{'s' if seasons != 1 else ''}" if seasons > 0 else "crafted for serialized binge-watching"
        p2_parts.append(
            f"As a {year} television series {season_phrase} (roughly {duration_min} minutes per episode), "
            f"{title} stands out for its {themes_text}."
        )
    else:
        p2_parts.append(
            f"Released in {year} with a runtime of approximately {duration_min} minutes, "
            f"{title} weaves together {themes_text}."
        )

    if directors and actors:
        p2_parts.append(
            f"Guided by {', '.join(directors[:2])} and anchored by performances from {', '.join(actors[:4])}, "
            f"every scene deepens the emotional stakes and visual mood."
        )
    elif actors:
        p2_parts.append(
            f"Led by a strong cast featuring {', '.join(actors[:4])}, "
            f"the character dynamics keep the narrative engaging from start to finish."
        )
    elif directors:
        p2_parts.append(
            f"Directed by {', '.join(directors[:2])}, the visual direction reinforces its signature tone and pacing."
        )

    # Paragraph 3: Recommendation profile & viewer mood cues (super useful for AI recommendations!)
    genre_tags = ", ".join(genres[:4]).lower() if genres else "character-driven storytelling"
    acclaim = (
        f"critically acclaimed (IMDb {rating}/10) "
        if isinstance(rating, (int, float)) and rating >= 8.0
        else (f"highly rated (IMDb {rating}/10) " if isinstance(rating, (int, float)) and rating >= 7.5 else "")
    )
    if mtype == "series":
        p3 = (
            f"Recommended for viewers seeking {acclaim}binge-worthy {genre_tags} series with rich long-form "
            f"character evolution, cliffhangers, and immersive multi-episode storytelling."
        )
    else:
        p3 = (
            f"Recommended for viewers looking for {acclaim}{genre_tags} cinema with strong atmosphere, "
            f"memorable themes, and rewarding rewatch value."
        )

    return f"{base}\n\n{' '.join(p2_parts)}\n\n{p3}"


def enrich_catalog_descriptions(db: Database) -> dict[str, int]:
    """Enriches all short descriptions in MongoDB (especially series) in-place with zero external requests."""
    docs = list(
        db["movies"].find(
            {},
            {
                "_id": 1,
                "title": 1,
                "media_type": 1,
                "description": 1,
                "release_year": 1,
                "rating": 1,
                "genres": 1,
                "actors": 1,
                "directors": 1,
                "seasons_count": 1,
                "duration_sec": 1,
            },
        )
    )
    ops: list[UpdateOne] = []
    for d in docs:
        old_desc = str(d.get("description") or "").strip()
        if len(old_desc) >= 420:
            continue
        new_desc = build_rich_description(d)
        if new_desc != old_desc:
            ops.append(UpdateOne({"_id": d["_id"]}, {"$set": {"description": new_desc}}))
    if ops:
        db["movies"].bulk_write(ops, ordered=False)
    logger.info("Enriched %d catalog descriptions in MongoDB.", len(ops))
    return {"checked": len(docs), "enriched": len(ops)}


KNOWN_SERIES_IMDB: dict[str, str] = {
    "breaking-bad": "tt0903747",
    "friends": "tt0108778",
    "the-office": "tt0386676",
}


async def hydrate_series_episodes(db: Database, slug: str, force: bool = False) -> dict[str, Any]:
    """Lazily fetches ALL seasons & episodes for a series ONCE and stores them cleanly in MongoDB."""
    movie = db["movies"].find_one({"slug": slug})
    if not movie or movie.get("media_type") != "series":
        return {"hydrated": 0, "seasons": 0}

    oid = movie["_id"]
    existing_count = db["episodes"].count_documents({"movie_id": oid})
    if existing_count > 0 and not force:
        return {"hydrated": existing_count, "seasons": movie.get("seasons_count", 1), "cached": True}

    imdb_id = (
        movie.get("imdb_id")
        or (slug.removeprefix("cm-series-") if slug.startswith("cm-series-") else None)
        or KNOWN_SERIES_IMDB.get(slug)
    )
    if not imdb_id:
        return {"hydrated": existing_count, "seasons": movie.get("seasons_count", 1)}

    meta = await fetch_discover_meta("series", imdb_id)
    if not meta:
        return {"hydrated": existing_count, "seasons": movie.get("seasons_count", 1)}

    eps = meta.get("episodes") or []
    ops: list[UpdateOne] = []
    valid_pairs: set[tuple[int, int]] = set()
    seasons_set: set[int] = set()
    for ep in eps:
        s_num = int(ep.get("season_number") or 0)
        e_num = int(ep.get("episode_number") or 0)
        if s_num <= 0 or e_num <= 0:
            continue
        valid_pairs.add((s_num, e_num))
        seasons_set.add(s_num)
        ep_desc = (ep.get("description") or "").strip() or (
            f"Season {s_num}, Episode {e_num} of {movie.get('title', '')}."
        )
        ops.append(
            UpdateOne(
                {"movie_id": oid, "season_number": s_num, "episode_number": e_num},
                {
                    "$set": {
                        "title": ep.get("title") or f"Episode {e_num}",
                        "description": ep_desc,
                        "duration_sec": int(ep.get("duration_sec") or movie.get("duration_sec") or 2700),
                        "still_key": ep.get("still_url") or movie.get("backdrop_key") or movie.get("poster_key"),
                    },
                    "$setOnInsert": {
                        "movie_id": oid,
                        "season_number": s_num,
                        "episode_number": e_num,
                        "raw_video_key": None,
                        "hls_master_key": None,
                        "hls_key_hex": None,
                        "preview_clip_key": None,
                        "media_status": "ready",
                        "transcode_job_id": None,
                    },
                },
                upsert=True,
            )
        )

    if ops:
        # Remove any stale/bogus episodes (e.g. old Season-0 specials) that aren't in the clean Cinemeta set
        stale_ids = [
            d["_id"]
            for d in db["episodes"].find(
                {"movie_id": oid, "hls_master_key": None},
                {"_id": 1, "season_number": 1, "episode_number": 1},
            )
            if (d.get("season_number"), d.get("episode_number")) not in valid_pairs
        ]
        if stale_ids:
            db["episodes"].delete_many({"_id": {"$in": stale_ids}})
        db["episodes"].bulk_write(ops, ordered=False)

    seasons_count = len(seasons_set) or int(meta.get("seasons_count") or 1)
    updates: dict[str, Any] = {"seasons_count": seasons_count, "imdb_id": imdb_id}
    if meta.get("description") and len(meta["description"]) > 120:
        enriched_doc = {**movie, "description": meta["description"], "seasons_count": seasons_count}
        updates["description"] = build_rich_description(enriched_doc)
    db["movies"].update_one({"_id": oid}, {"$set": updates})
    logger.info("Hydrated %d episodes across %d seasons for %s.", len(ops), seasons_count, slug)
    return {"hydrated": len(ops), "seasons": seasons_count}


FRANCHISE_SEARCH_QUERIES: tuple[str, ...] = (
    "The Godfather",
    "The Hobbit",
    "Harry Potter",
    "The Matrix",
    "Star Wars",
    "Pirates of the Caribbean",
    "Mission Impossible",
    "John Wick",
    "Guardians of the Galaxy",
    "Iron Man",
    "Toy Story",
    "Shrek",
    "Kung Fu Panda",
    "How to Train Your Dragon",
    "Inside Out",
    "Avatar",
    "Kill Bill",
    "Back to the Future",
    "Indiana Jones",
    "Jurassic Park",
    "Deadpool",
    "Rocky",
    "Creed",
    "Alien",
    "Paddington",
    "Mad Max",
    "Terminator",
)


async def complete_franchise_parts(db: Database) -> dict[str, int]:
    """Fetches missing sequel/part entries for major multi-part movie franchises via Cinemeta search,
    upserts them into MongoDB with enriched descriptions, and preserves all existing local data.
    """
    existing_slugs = {d["slug"] for d in db["movies"].find({}, {"slug": 1})}
    existing_titles = {
        (d.get("media_type"), (d.get("title") or "").strip().lower())
        for d in db["movies"].find({}, {"media_type": 1, "title": 1})
    }

    sem = asyncio.Semaphore(8)
    async with httpx.AsyncClient(
        headers={"User-Agent": "VesperStreamingPlatform/3.0"},
        follow_redirects=True,
        timeout=15.0,
    ) as client:
        async def _search(q: str) -> list[dict[str, Any]]:
            async with sem:
                try:
                    r = await client.get(f"{META_BASE}/catalog/movie/top/search={quote(q)}.json")
                    if r.status_code == 200:
                        metas = (r.json() or {}).get("metas") or []
                        return [m for m in metas if isinstance(m, dict)]
                except Exception as exc:
                    logger.debug("Franchise search skipped (%s): %s", q, exc)
                return []

        results = await asyncio.gather(*(_search(q) for q in FRANCHISE_SEARCH_QUERIES))

    now = datetime.now(timezone.utc)
    ops: list[UpdateOne] = []
    added = 0
    for q, metas in zip(FRANCHISE_SEARCH_QUERIES, results):
        q_root = q.lower().replace(":", "").strip()
        for raw in metas:
            norm = _normalize_item(raw, default_type="movie", include_episodes=False)
            if not norm:
                continue
            title_low = norm["title"].lower().replace(":", "")
            # Only ingest genuine franchise entries matching the query root (avoid unrelated search noise)
            if q_root not in title_low and not (q == "Alien" and title_low.startswith("aliens")):
                continue
            if norm["slug"] in existing_slugs or ("movie", norm["title"].strip().lower()) in existing_titles:
                continue
            existing_slugs.add(norm["slug"])
            existing_titles.add(("movie", norm["title"].strip().lower()))
            added += 1

            doc_fields: dict[str, Any] = {
                "title": norm["title"],
                "media_type": "movie",
                "description": build_rich_description(norm),
                "release_year": norm["release_year"],
                "genres": norm["genres"],
                "rating": norm["rating"],
                "duration_sec": norm["duration_sec"],
                "poster_key": norm["poster_url"],
                "backdrop_key": norm["backdrop_url"],
                "trailer_url": norm["trailer_url"],
                "actors": norm["actors"],
                "directors": norm["directors"],
                "seasons_count": 0,
                "imdb_id": str(raw.get("imdb_id") or raw.get("id") or "").strip() or None,
                "source": "cinemeta",
                "updated_at": now,
            }
            ops.append(
                UpdateOne(
                    {"slug": norm["slug"]},
                    {
                        "$set": doc_fields,
                        "$setOnInsert": {
                            "slug": norm["slug"],
                            "raw_video_key": None,
                            "hls_master_key": None,
                            "hls_key_hex": None,
                            "preview_clip_key": None,
                            "media_status": "ready",
                            "transcode_job_id": None,
                            "featured": False,
                            "created_at": now,
                        },
                    },
                    upsert=True,
                )
            )

    if ops:
        db["movies"].bulk_write(ops, ordered=False)
    logger.info("Added %d missing multi-part movie franchise entries to MongoDB.", added)
    return {"added": added}


async def sync_high_rated_cinemeta(
    db: Database,
    min_rating: float = 7.5,
    max_skip: int = 2500,
) -> dict[str, int]:
    """Deep-scans Cinemeta `imdbRating` & `top` feeds up to `max_skip` and upserts ONLY titles
    with `rating >= min_rating` into MongoDB (preserving all existing local MinIO poster keys).
    """
    urls: list[tuple[str, str]] = []
    for mtype in ("movie", "series"):
        for feed in ("imdbRating", "top"):
            for skip in range(500, max_skip + 1, 50):
                urls.append((mtype, f"{CATALOG_BASE}/{mtype}/{feed}/skip={skip}.json"))

    sem = asyncio.Semaphore(16)
    async with httpx.AsyncClient(
        headers={"User-Agent": "VesperStreamingPlatform/3.0"},
        follow_redirects=True,
        timeout=20.0,
    ) as client:
        async def _fetch(mtype: str, u: str) -> tuple[str, list[dict[str, Any]]]:
            async with sem:
                try:
                    r = await client.get(u)
                    if r.status_code == 200:
                        metas = (r.json() or {}).get("metas") or []
                        if isinstance(metas, list):
                            return mtype, metas
                except Exception:
                    pass
                return mtype, []

        batches = await asyncio.gather(*(_fetch(m, u) for m, u in urls))

    existing_slugs = {d["slug"] for d in db["movies"].find({}, {"slug": 1})}
    existing_titles = {
        (d.get("media_type"), (d.get("title") or "").strip().lower())
        for d in db["movies"].find({}, {"media_type": 1, "title": 1})
    }

    now = datetime.now(timezone.utc)
    ops: list[UpdateOne] = []
    added_movies = 0
    added_series = 0

    for mtype, metas in batches:
        for raw in metas:
            if not isinstance(raw, dict):
                continue
            norm = _normalize_item(raw, default_type=mtype, include_episodes=False)
            if not norm:
                continue
            if (norm.get("rating") or 0.0) < min_rating:
                continue
            key = (norm["media_type"], norm["title"].strip().lower())
            if norm["slug"] in existing_slugs or key in existing_titles:
                continue
            existing_slugs.add(norm["slug"])
            existing_titles.add(key)

            if norm["media_type"] == "movie":
                added_movies += 1
            else:
                added_series += 1

            ops.append(
                UpdateOne(
                    {"slug": norm["slug"]},
                    {
                        "$set": {
                            "title": norm["title"],
                            "media_type": norm["media_type"],
                            "description": build_rich_description(norm),
                            "release_year": norm["release_year"],
                            "genres": norm["genres"],
                            "rating": norm["rating"],
                            "duration_sec": norm["duration_sec"],
                            "poster_key": norm["poster_url"],
                            "backdrop_key": norm["backdrop_url"],
                            "trailer_url": norm["trailer_url"],
                            "actors": norm["actors"],
                            "directors": norm["directors"],
                            "seasons_count": norm["seasons_count"],
                            "imdb_id": str(raw.get("imdb_id") or raw.get("id") or "").strip() or None,
                            "source": "cinemeta",
                            "updated_at": now,
                        },
                        "$setOnInsert": {
                            "slug": norm["slug"],
                            "raw_video_key": None,
                            "hls_master_key": None,
                            "hls_key_hex": None,
                            "preview_clip_key": None,
                            "media_status": "ready",
                            "transcode_job_id": None,
                            "featured": False,
                            "created_at": now,
                        },
                    },
                    upsert=True,
                )
            )

    if ops:
        db["movies"].bulk_write(ops, ordered=False)

    total_high_movies = db["movies"].count_documents({"media_type": "movie", "rating": {"$gte": min_rating}})
    total_high_series = db["movies"].count_documents({"media_type": "series", "rating": {"$gte": min_rating}})
    logger.info(
        "Deep high-rated sync added %d movies & %d series (total >= %.1f: %d movies, %d series).",
        added_movies,
        added_series,
        min_rating,
        total_high_movies,
        total_high_series,
    )
    return {
        "added_movies": added_movies,
        "added_series": added_series,
        "total_high_movies": total_high_movies,
        "total_high_series": total_high_series,
    }


async def drip_cache_missing_posters(db: Database, batch_size: int = 5, interval_sec: float = 180.0) -> None:
    """Background gentle drip: caches up to `batch_size` missing posters every `interval_sec`
    so the catalog slowly reaches 100% local MinIO posters with zero noticeable load.
    """
    await asyncio.sleep(30.0)
    while True:
        try:
            docs = list(
                db["movies"]
                .find(
                    {"poster_key": {"$regex": "^https?://"}},
                    {"_id": 1, "slug": 1, "poster_key": 1},
                )
                .sort([("rating", -1)])
                .limit(batch_size)
            )
            if docs:
                s3 = get_s3_client()
                ops: list[UpdateOne] = []
                async with httpx.AsyncClient(
                    headers={"User-Agent": "VesperStreamingPlatform/3.0"},
                    follow_redirects=True,
                    timeout=12.0,
                ) as client:
                    for doc in docs:
                        slug = doc["slug"]
                        s3_key = f"posters/cm-{slug}.jpg"
                        raw_url = str(doc["poster_key"]).replace("/poster/medium/", "/poster/small/")
                        try:
                            r = await client.get(raw_url)
                            if r.status_code == 200 and len(r.content) > 512:
                                ctype = r.headers.get("content-type", "image/jpeg").split(";")[0].strip() or "image/jpeg"
                                await asyncio.to_thread(
                                    s3.put_object,
                                    Bucket=config.MINIO_BUCKET_NAME,
                                    Key=s3_key,
                                    Body=r.content,
                                    ContentType=ctype,
                                )
                                ops.append(UpdateOne({"_id": doc["_id"]}, {"$set": {"poster_key": s3_key}}))
                        except Exception:
                            pass
                        await asyncio.sleep(1.0)
                if ops:
                    db["movies"].bulk_write(ops, ordered=False)
                    logger.info("Background drip cached %d additional posters into local MinIO.", len(ops))
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.debug("Background poster drip skipped: %s", exc)
        await asyncio.sleep(interval_sec)
