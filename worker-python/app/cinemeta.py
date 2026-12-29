"""Live On-Demand Movie & Series Discovery via Stremio Cinemeta (Keyless, Zero DB Writes).

Fetches lightweight JSON metadata (titles, synopses, IMDb ratings, cast, directors,
official CDN posters/backdrops, YouTube trailers, and series episodes) on demand with
an in-memory TTL cache so browsing thousands of films uses minimal bandwidth and
zero MongoDB/MinIO storage.
"""

import asyncio
import re
import time
from typing import Any
from urllib.parse import quote

import httpx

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
                for idx, v in enumerate(raw_videos[:80]):
                    if not isinstance(v, dict):
                        continue
                    s_num = int(v.get("season") or 1)
                    e_num = int(v.get("episode") or v.get("number") or (idx + 1))
                    if s_num <= 0:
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
        "id": imdb_id,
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
