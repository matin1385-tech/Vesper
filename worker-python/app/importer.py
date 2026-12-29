"""Automated Catalog & Media Importer for Vesper v3.0.

Connects to legal, free public media metadata & open-cinema APIs:
- TVmaze API (keyless): TV series, seasons, episodes, cast, and posters
- KinoCheck API (keyless): Official HD movie & series YouTube trailers + trending releases
- Internet Archive Movies API (keyless): Public-domain full movies + optional direct MP4 ingest to MinIO -> RabbitMQ -> FFmpeg HLS
- TMDB API (optional, when TMDB_ACCESS_TOKEN or TMDB_API_KEY is configured): Movies/TV + en-US/fa-IR + HD posters & trailers
"""

import asyncio
import io
import logging
import re
import tempfile
import uuid
from datetime import datetime, timezone
from html import unescape
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx
from PIL import Image
from pymongo.database import Database

from . import config
from .consumer import AsyncRabbitConsumers
from .logging_ctx import request_id_var
from .seeder import slugify
from .transcoder import get_s3_client

logger = logging.getLogger("vesper.importer")

USER_AGENT = "VesperStreamingPlatform/3.0 (+https://github.com/matin1385-tech/Vesper)"
MAX_ARCHIVE_VIDEO_BYTES = 75 * 1024 * 1024  # 75 MB cap for automatic MP4 -> HLS ingest


def _strip_html(text: str | None) -> str:
    if not text:
        return ""
    cleaned = re.sub(r"<[^>]+>", " ", text)
    cleaned = unescape(cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _extract_year(raw: Any, default: int = 2024) -> int:
    if isinstance(raw, int) and 1888 <= raw <= 2100:
        return raw
    if isinstance(raw, str):
        m = re.search(r"(19\d{2}|20\d{2})", raw)
        if m:
            return int(m.group(1))
    return default


def _normalize_genres(raw: Any, fallback: str = "Drama") -> list[str]:
    if isinstance(raw, list):
        out = [str(g).strip() for g in raw if str(g).strip()]
        return out[:4] or [fallback]
    if isinstance(raw, str):
        out = [g.strip() for g in re.split(r"[,;/|]", raw) if g.strip()]
        return out[:4] or [fallback]
    return [fallback]


def _optimize_and_upload_image(raw_bytes: bytes, s3_key: str, max_size: tuple[int, int]) -> str:
    """Validates and resizes image bytes via Pillow, converts to progressive JPEG, uploads to MinIO."""
    with Image.open(io.BytesIO(raw_bytes)) as img:
        if img.mode in ("RGBA", "LA", "P"):
            rgb = Image.new("RGB", img.size, (20, 15, 34))
            converted = img.convert("RGBA")
            rgb.paste(converted, mask=converted.split()[-1])
            img = rgb
        elif img.mode != "RGB":
            img = img.convert("RGB")
        img.thumbnail(max_size, Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=84, optimize=True, progressive=True)
        jpeg_bytes = buf.getvalue()

    s3 = get_s3_client()
    s3.put_object(
        Bucket=config.MINIO_BUCKET_NAME,
        Key=s3_key,
        Body=jpeg_bytes,
        ContentType="image/jpeg",
    )
    return s3_key


async def _fetch_and_store_image(
    client: httpx.AsyncClient,
    url: str | None,
    s3_key: str,
    max_size: tuple[int, int] = (600, 900),
) -> str | None:
    if not url:
        return None
    try:
        resp = await client.get(url, follow_redirects=True, timeout=20.0)
        if resp.status_code != 200 or len(resp.content) < 512:
            return None
        return await asyncio.to_thread(_optimize_and_upload_image, resp.content, s3_key, max_size)
    except Exception as exc:
        logger.debug("Image fetch/upload skipped for %s: %s", url, exc)
        return None


def _upsert_movie(db: Database, doc: dict[str, Any]) -> tuple[Any, bool]:
    """Upserts a movie/series by slug while preserving existing HLS/preview keys if already transcoded."""
    now = datetime.now(timezone.utc)
    slug = doc["slug"]
    existing = db["movies"].find_one({"slug": slug})

    if existing:
        updates: dict[str, Any] = {"updated_at": now}
        if doc.get("description") and (
            not existing.get("description") or len(doc["description"]) > len(existing.get("description", ""))
        ):
            updates["description"] = doc["description"]
        if doc.get("poster_key") and not existing.get("poster_key"):
            updates["poster_key"] = doc["poster_key"]
        if doc.get("backdrop_key") and not existing.get("backdrop_key"):
            updates["backdrop_key"] = doc["backdrop_key"]
        if doc.get("trailer_url") and not existing.get("trailer_url"):
            updates["trailer_url"] = doc["trailer_url"]
        if doc.get("rating") is not None and existing.get("rating") is None:
            updates["rating"] = float(doc["rating"])
        if doc.get("actors") and not existing.get("actors"):
            updates["actors"] = doc["actors"]
        if doc.get("directors") and not existing.get("directors"):
            updates["directors"] = doc["directors"]
        if doc.get("seasons_count", 0) > existing.get("seasons_count", 0):
            updates["seasons_count"] = doc["seasons_count"]
        if doc.get("genres") and not existing.get("genres"):
            updates["genres"] = doc["genres"]

        db["movies"].update_one({"_id": existing["_id"]}, {"$set": updates})
        return existing["_id"], False

    full_doc = {
        "slug": slug,
        "title": doc["title"],
        "media_type": doc.get("media_type", "movie"),
        "description": doc.get("description") or f"{doc['title']} — curated on Vesper.",
        "release_year": int(doc.get("release_year") or 2024),
        "genres": doc.get("genres") or ["Drama"],
        "rating": float(doc["rating"]) if doc.get("rating") is not None else None,
        "duration_sec": int(doc["duration_sec"]) if doc.get("duration_sec") else (3000 if doc.get("media_type") == "series" else 6600),
        "poster_key": doc.get("poster_key"),
        "backdrop_key": doc.get("backdrop_key") or doc.get("poster_key"),
        "trailer_url": doc.get("trailer_url"),
        "raw_video_key": None,
        "hls_master_key": None,
        "hls_key_hex": None,
        "preview_clip_key": None,
        "media_status": "pending",
        "transcode_job_id": None,
        "actors": doc.get("actors") or [],
        "directors": doc.get("directors") or [],
        "seasons_count": int(doc.get("seasons_count") or 0),
        "featured": False,
        "source": doc.get("source", "external"),
        "created_at": now,
        "updated_at": now,
    }
    res = db["movies"].insert_one(full_doc)
    return res.inserted_id, True


def _upsert_episode(db: Database, ep_doc: dict[str, Any]) -> bool:
    filt = {
        "movie_id": ep_doc["movie_id"],
        "season_number": ep_doc["season_number"],
        "episode_number": ep_doc["episode_number"],
    }
    existing = db["episodes"].find_one(filt)
    if existing:
        updates: dict[str, Any] = {}
        if ep_doc.get("still_key") and not existing.get("still_key"):
            updates["still_key"] = ep_doc["still_key"]
        if ep_doc.get("description") and not existing.get("description"):
            updates["description"] = ep_doc["description"]
        if updates:
            db["episodes"].update_one({"_id": existing["_id"]}, {"$set": updates})
        return False

    db["episodes"].insert_one(
        {
            "movie_id": ep_doc["movie_id"],
            "season_number": int(ep_doc["season_number"]),
            "episode_number": int(ep_doc["episode_number"]),
            "title": ep_doc["title"] or f"Episode {ep_doc['episode_number']}",
            "description": ep_doc.get("description") or "",
            "duration_sec": int(ep_doc.get("duration_sec") or 2700),
            "still_key": ep_doc.get("still_key"),
            "raw_video_key": None,
            "hls_master_key": None,
            "hls_key_hex": None,
            "preview_clip_key": None,
            "media_status": "pending",
            "transcode_job_id": None,
        }
    )
    return True


def _kinocheck_extract_youtube(payload: Any) -> tuple[str | None, str | None]:
    """Extracts (youtube_url, thumbnail_url) from a KinoCheck movie/show/trailer object."""
    if not isinstance(payload, dict):
        return None, None
    trailer = payload.get("trailer") if isinstance(payload.get("trailer"), dict) else payload
    yt_id = trailer.get("youtube_video_id")
    if not yt_id and isinstance(payload.get("videos"), list):
        for v in payload["videos"]:
            if isinstance(v, dict) and v.get("youtube_video_id"):
                yt_id = v["youtube_video_id"]
                trailer = v
                break
    yt_url = f"https://www.youtube.com/watch?v={yt_id}" if yt_id else None
    thumb = trailer.get("youtube_thumbnail") or trailer.get("thumbnail")
    return yt_url, thumb


async def _lookup_kinocheck_trailer(
    client: httpx.AsyncClient,
    title: str,
    media_type: str = "movie",
    imdb_id: str | None = None,
) -> tuple[str | None, str | None]:
    """Keyless trailer lookup via KinoCheck API (prefers imdb_id; falls back gracefully on miss/rate-limit)."""
    endpoint = "shows" if media_type == "series" else "movies"
    params = {"imdb_id": imdb_id, "language": "en"} if imdb_id else {"title": title, "language": "en"}
    try:
        resp = await client.get(
            f"https://api.kinocheck.com/{endpoint}",
            params=params,
            timeout=15.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            yt_url, thumb = _kinocheck_extract_youtube(data)
            if yt_url:
                return yt_url, thumb
    except Exception:
        pass
    return None, None


# ---------------------------------------------------------------------------
# Source 1: TVmaze (Keyless — Series, Seasons, Episodes, Cast, Posters)
# ---------------------------------------------------------------------------
async def import_from_tvmaze(
    db: Database,
    client: httpx.AsyncClient,
    query: str | None = None,
    limit: int = 5,
) -> dict[str, Any]:
    imported: list[dict[str, Any]] = []
    updated = 0
    episodes_added = 0
    errors: list[str] = []

    try:
        if query:
            r = await client.get(
                "https://api.tvmaze.com/search/shows",
                params={"q": query},
                timeout=15.0,
            )
            r.raise_for_status()
            shows = [item["show"] for item in r.json() if isinstance(item, dict) and item.get("show")]
        else:
            r = await client.get("https://api.tvmaze.com/shows", params={"page": 0}, timeout=15.0)
            r.raise_for_status()
            raw_shows = r.json()
            shows = sorted(
                (s for s in raw_shows if isinstance(s, dict) and s.get("image")),
                key=lambda s: float((s.get("rating") or {}).get("average") or 0.0),
                reverse=True,
            )
    except Exception as exc:
        return {"source": "tvmaze", "imported": [], "updated": 0, "episodes_added": 0, "transcode_queued": 0, "errors": [str(exc)]}

    for show in shows[:limit]:
        try:
            show_id = show.get("id")
            title = (show.get("name") or "").strip()
            if not show_id or not title:
                continue

            # Fetch embedded episodes & cast
            detail_r = await client.get(
                f"https://api.tvmaze.com/shows/{show_id}",
                params=[("embed[]", "episodes"), ("embed[]", "cast")],
                timeout=15.0,
            )
            detail = detail_r.json() if detail_r.status_code == 200 else show

            slug = slugify(title)
            img_info = detail.get("image") or show.get("image") or {}
            poster_src = img_info.get("original") or img_info.get("medium")
            poster_key = await _fetch_and_store_image(
                client, poster_src, f"posters/tvmaze-{slug}.jpg", max_size=(600, 900)
            )

            embedded = detail.get("_embedded") or {}
            cast_list = embedded.get("cast") or []
            actors = []
            for c in cast_list:
                name = ((c.get("person") or {}).get("name") or "").strip()
                if name and name not in actors:
                    actors.append(name)
                if len(actors) >= 8:
                    break

            ep_list = embedded.get("episodes") or []
            seasons = {int(e.get("season") or 1) for e in ep_list if e.get("season")}
            avg_runtime_min = detail.get("averageRuntime") or detail.get("runtime") or 45

            # Optional keyless trailer enrichment from KinoCheck (using IMDb ID from TVmaze externals)
            imdb_id = (detail.get("externals") or show.get("externals") or {}).get("imdb")
            trailer_url, _ = await _lookup_kinocheck_trailer(client, title, media_type="series", imdb_id=imdb_id)

            doc = {
                "slug": slug,
                "title": title,
                "media_type": "series",
                "description": _strip_html(detail.get("summary")) or f"{title} — imported from TVmaze.",
                "release_year": _extract_year(detail.get("premiered")),
                "genres": _normalize_genres(detail.get("genres"), fallback="Drama"),
                "rating": (detail.get("rating") or {}).get("average"),
                "duration_sec": int(avg_runtime_min) * 60,
                "poster_key": poster_key,
                "backdrop_key": poster_key,
                "trailer_url": trailer_url,
                "actors": actors,
                "directors": [],
                "seasons_count": len(seasons) or 1,
                "source": "tvmaze",
            }
            oid, is_new = await asyncio.to_thread(_upsert_movie, db, doc)

            # Upsert up to 24 episodes so series details & WatchPage season/episode selector are rich
            for ep in ep_list[:24]:
                ep_season = int(ep.get("season") or 1)
                ep_num = int(ep.get("number") or 1)
                ep_still_src = (ep.get("image") or {}).get("original") or (ep.get("image") or {}).get("medium")
                still_key = poster_key
                if ep_still_src and ep_season <= 2 and ep_num <= 4:
                    uploaded_still = await _fetch_and_store_image(
                        client,
                        ep_still_src,
                        f"posters/tvmaze-{slug}-s{ep_season}e{ep_num}.jpg",
                        max_size=(960, 540),
                    )
                    if uploaded_still:
                        still_key = uploaded_still

                created_ep = await asyncio.to_thread(
                    _upsert_episode,
                    db,
                    {
                        "movie_id": oid,
                        "season_number": ep_season,
                        "episode_number": ep_num,
                        "title": (ep.get("name") or f"Episode {ep_num}").strip(),
                        "description": _strip_html(ep.get("summary")),
                        "duration_sec": int(ep.get("runtime") or avg_runtime_min or 45) * 60,
                        "still_key": still_key,
                    },
                )
                if created_ep:
                    episodes_added += 1

            if is_new:
                imported.append({"title": title, "slug": slug, "media_type": "series", "source": "tvmaze"})
            else:
                updated += 1
        except Exception as exc:
            errors.append(f"tvmaze:{show.get('name', '?')}: {exc}")

    return {
        "source": "tvmaze",
        "imported": imported,
        "updated": updated,
        "episodes_added": episodes_added,
        "transcode_queued": 0,
        "errors": errors,
    }


# ---------------------------------------------------------------------------
# Source 2: KinoCheck (Keyless — Official HD Trailers & Trending Releases)
# ---------------------------------------------------------------------------
async def import_from_kinocheck(
    db: Database,
    client: httpx.AsyncClient,
    query: str | None = None,
    limit: int = 5,
) -> dict[str, Any]:
    imported: list[dict[str, Any]] = []
    updated = 0
    errors: list[str] = []

    items: list[dict[str, Any]] = []
    try:
        if query:
            # Try direct title lookup first
            for ep_name, mtype in (("movies", "movie"), ("shows", "series")):
                r = await client.get(
                    f"https://api.kinocheck.com/{ep_name}",
                    params={"title": query, "language": "en"},
                    timeout=12.0,
                )
                if r.status_code == 200:
                    data = r.json()
                    if isinstance(data, dict) and data.get("title"):
                        data["_media_type"] = mtype
                        items.append(data)

        if not items:
            # Fetch trending trailers (keyless)
            r = await client.get(
                "https://api.kinocheck.com/trailers/trending",
                params={"language": "en"},
                timeout=25.0,
            )
            r.raise_for_status()
            raw = r.json()
            candidates: list[dict[str, Any]] = []
            if isinstance(raw, dict):
                for key, val in raw.items():
                    if key.startswith("_") or not isinstance(val, dict):
                        continue
                    candidates.append(val)
            elif isinstance(raw, list):
                candidates = [v for v in raw if isinstance(v, dict)]

            if query:
                q_low = query.lower()
                filtered = [c for c in candidates if q_low in str(c.get("title", "")).lower()]
                items = filtered or candidates
            else:
                items = candidates
    except Exception as exc:
        err_msg = f"{type(exc).__name__}: {exc}".strip(": ")
        return {"source": "kinocheck", "imported": [], "updated": 0, "episodes_added": 0, "transcode_queued": 0, "errors": [err_msg]}

    seen_slugs: set[str] = set()
    for item in items:
        if len(imported) + updated >= limit:
            break
        try:
            raw_title = (item.get("title") or "").strip()
            if not raw_title:
                continue
            # Clean trailing "Trailer ..." suffix that KinoCheck sometimes appends on feed items
            clean_title = re.sub(
                r"\s*[\(\[]?(official\s+)?(teaser\s+)?trailer(\s+#?\d+)?(\s+\(\d{4}\))?[\)\]]?\s*$",
                "",
                raw_title,
                flags=re.IGNORECASE,
            ).strip() or raw_title

            slug = slugify(clean_title)
            if slug in seen_slugs:
                continue
            seen_slugs.add(slug)

            yt_url, thumb_url = _kinocheck_extract_youtube(item)
            if not yt_url:
                continue

            poster_key = await _fetch_and_store_image(
                client,
                thumb_url,
                f"posters/kinocheck-{slug}.jpg",
                max_size=(960, 540),
            )
            genres = _normalize_genres(item.get("genres") or item.get("categories"), fallback="Cinema")
            year = _extract_year(item.get("release_date") or item.get("published") or raw_title)

            doc = {
                "slug": slug,
                "title": clean_title,
                "media_type": item.get("_media_type", "movie"),
                "description": (item.get("description") or f"Official HD trailer for {clean_title} via KinoCheck.").strip(),
                "release_year": year,
                "genres": genres,
                "rating": None,
                "duration_sec": 6900,
                "poster_key": poster_key,
                "backdrop_key": poster_key,
                "trailer_url": yt_url,
                "actors": [],
                "directors": [],
                "seasons_count": 0,
                "source": "kinocheck",
            }
            _, is_new = await asyncio.to_thread(_upsert_movie, db, doc)
            if is_new:
                imported.append({"title": clean_title, "slug": slug, "media_type": doc["media_type"], "source": "kinocheck"})
            else:
                updated += 1
        except Exception as exc:
            errors.append(f"kinocheck:{item.get('title', '?')}: {exc}")

    return {
        "source": "kinocheck",
        "imported": imported,
        "updated": updated,
        "episodes_added": 0,
        "transcode_queued": 0,
        "errors": errors,
    }


# ---------------------------------------------------------------------------
# Source 3: Internet Archive (Keyless — Public-Domain Full Movies + HLS Ingest)
# ---------------------------------------------------------------------------
def _pick_archive_mp4(files: list[dict[str, Any]]) -> tuple[str | None, int]:
    """Selects the best H.264/MPEG4 file under MAX_ARCHIVE_VIDEO_BYTES for smooth FFmpeg ingest."""
    candidates: list[tuple[int, str]] = []
    for f in files:
        name = str(f.get("name") or "")
        if not name.lower().endswith(".mp4"):
            continue
        try:
            size = int(f.get("size") or 0)
        except (TypeError, ValueError):
            size = 0
        if 500_000 < size <= MAX_ARCHIVE_VIDEO_BYTES:
            candidates.append((size, name))
    if not candidates:
        return None, 0
    # Prefer smallest decent-quality MP4 so transcode finishes rapidly
    candidates.sort(key=lambda pair: pair[0])
    size, name = candidates[0]
    return name, size


async def _ingest_archive_mp4_to_hls(
    db: Database,
    client: httpx.AsyncClient,
    consumers: AsyncRabbitConsumers | None,
    movie_oid: Any,
    identifier: str,
    mp4_name: str,
    req_id: str,
) -> bool:
    """Downloads a public-domain MP4 into MinIO raw/* and queues a RabbitMQ transcode job."""
    if not consumers or not consumers.connected:
        return False

    download_url = f"https://archive.org/download/{quote(identifier)}/{quote(mp4_name)}"
    job_id = str(uuid.uuid4())
    raw_key = f"raw/movies/{movie_oid}/{job_id}.mp4"

    try:
        with tempfile.TemporaryDirectory(prefix="vesper_ia_") as tmp:
            local_mp4 = Path(tmp) / "movie.mp4"
            total = 0
            async with client.stream("GET", download_url, follow_redirects=True, timeout=120.0) as resp:
                if resp.status_code != 200:
                    return False
                with local_mp4.open("wb") as fh:
                    async for chunk in resp.aiter_bytes(chunk_size=1024 * 256):
                        total += len(chunk)
                        if total > MAX_ARCHIVE_VIDEO_BYTES + 2 * 1024 * 1024:
                            return False
                        fh.write(chunk)

            if total < 200_000:
                return False

            def _upload():
                s3 = get_s3_client()
                with local_mp4.open("rb") as fh:
                    s3.upload_fileobj(
                        fh,
                        config.MINIO_BUCKET_NAME,
                        raw_key,
                        ExtraArgs={"ContentType": "video/mp4"},
                    )

            await asyncio.to_thread(_upload)

        await asyncio.to_thread(
            db["movies"].update_one,
            {"_id": movie_oid},
            {
                "$set": {
                    "raw_video_key": raw_key,
                    "media_status": "processing",
                    "transcode_job_id": job_id,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
        return await consumers.publish_transcode_job(
            {
                "job_id": job_id,
                "target_kind": "movie",
                "target_id": str(movie_oid),
                "raw_video_key": raw_key,
                "uploaded_by": "archive-importer",
                "request_id": req_id,
                "encrypt": False,
            },
            request_id=req_id,
        )
    except Exception as exc:
        logger.warning("Archive MP4 ingest skipped for %s: %s", identifier, exc)
        return False


async def import_from_archive(
    db: Database,
    client: httpx.AsyncClient,
    consumers: AsyncRabbitConsumers | None = None,
    query: str | None = None,
    limit: int = 4,
    ingest_video: bool = False,
) -> dict[str, Any]:
    imported: list[dict[str, Any]] = []
    updated = 0
    transcode_queued = 0
    errors: list[str] = []
    req_id = request_id_var.get("-")

    q_expr = 'mediatype:movies AND (collection:feature_films OR collection:sci_fi_horror OR collection:film_noir)'
    if query:
        safe_q = re.sub(r'["\\]', " ", query).strip()
        q_expr = f'mediatype:movies AND title:({safe_q})'

    try:
        r = await client.get(
            "https://archive.org/advancedsearch.php",
            params={
                "q": q_expr,
                "fl[]": ["identifier", "title", "year", "description", "creator", "subject"],
                "sort[]": "downloads desc",
                "rows": str(min(max(limit * 2, 6), 20)),
                "page": "1",
                "output": "json",
            },
            timeout=20.0,
        )
        r.raise_for_status()
        docs = ((r.json().get("response") or {}).get("docs")) or []
    except Exception as exc:
        return {"source": "archive", "imported": [], "updated": 0, "episodes_added": 0, "transcode_queued": 0, "errors": [str(exc)]}

    for item in docs:
        if len(imported) + updated >= limit:
            break
        identifier = str(item.get("identifier") or "").strip()
        raw_title = item.get("title")
        if isinstance(raw_title, list):
            raw_title = raw_title[0] if raw_title else ""
        title = str(raw_title or "").strip()
        if not identifier or not title:
            continue

        try:
            slug = slugify(title)
            meta_r = await client.get(f"https://archive.org/metadata/{quote(identifier)}", timeout=15.0)
            meta_json = meta_r.json() if meta_r.status_code == 200 else {}
            metadata = meta_json.get("metadata") or {}
            files = meta_json.get("files") or []

            raw_desc = metadata.get("description") or item.get("description") or ""
            if isinstance(raw_desc, list):
                raw_desc = " ".join(str(x) for x in raw_desc)
            description = _strip_html(str(raw_desc))[:600] or f"{title} — Public-domain classic from Internet Archive."

            creator = metadata.get("creator") or item.get("creator")
            directors = [creator] if isinstance(creator, str) and creator.strip() else (
                [str(c) for c in creator[:2]] if isinstance(creator, list) else []
            )
            genres = _normalize_genres(metadata.get("subject") or item.get("subject"), fallback="Classic")

            poster_key = await _fetch_and_store_image(
                client,
                f"https://archive.org/services/img/{quote(identifier)}",
                f"posters/archive-{slug}.jpg",
                max_size=(600, 900),
            )

            doc = {
                "slug": slug,
                "title": title,
                "media_type": "movie",
                "description": description,
                "release_year": _extract_year(metadata.get("year") or item.get("year"), default=1968),
                "genres": genres,
                "rating": 7.4,
                "duration_sec": 5400,
                "poster_key": poster_key,
                "backdrop_key": poster_key,
                "trailer_url": f"https://archive.org/embed/{quote(identifier)}",
                "actors": [],
                "directors": directors,
                "seasons_count": 0,
                "source": "archive",
            }
            oid, is_new = await asyncio.to_thread(_upsert_movie, db, doc)

            if ingest_video:
                mp4_name, _ = _pick_archive_mp4(files)
                if mp4_name:
                    queued = await _ingest_archive_mp4_to_hls(
                        db, client, consumers, oid, identifier, mp4_name, req_id
                    )
                    if queued:
                        transcode_queued += 1

            if is_new:
                imported.append({"title": title, "slug": slug, "media_type": "movie", "source": "archive"})
            else:
                updated += 1
        except Exception as exc:
            errors.append(f"archive:{identifier}: {exc}")

    return {
        "source": "archive",
        "imported": imported,
        "updated": updated,
        "episodes_added": 0,
        "transcode_queued": transcode_queued,
        "errors": errors,
    }


# ---------------------------------------------------------------------------
# Source 4: TMDB (Optional — activates automatically if API key/token is set)
# ---------------------------------------------------------------------------
def tmdb_configured() -> bool:
    return bool(config.TMDB_ACCESS_TOKEN or config.TMDB_API_KEY)


async def _tmdb_get(client: httpx.AsyncClient, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    headers: dict[str, str] = {"Accept": "application/json"}
    q = dict(params or {})
    if config.TMDB_ACCESS_TOKEN:
        headers["Authorization"] = f"Bearer {config.TMDB_ACCESS_TOKEN}"
    elif config.TMDB_API_KEY:
        q["api_key"] = config.TMDB_API_KEY
    r = await client.get(f"https://api.themoviedb.org/3{path}", params=q, headers=headers, timeout=15.0)
    r.raise_for_status()
    return r.json()


async def import_from_tmdb(
    db: Database,
    client: httpx.AsyncClient,
    query: str | None = None,
    limit: int = 5,
    lang: str = "en-US",
) -> dict[str, Any]:
    if not tmdb_configured():
        return {
            "source": "tmdb",
            "imported": [],
            "updated": 0,
            "episodes_added": 0,
            "transcode_queued": 0,
            "errors": ["TMDB_ACCESS_TOKEN or TMDB_API_KEY is not configured in .env (optional)."],
        }

    imported: list[dict[str, Any]] = []
    updated = 0
    errors: list[str] = []

    try:
        if query:
            res = await _tmdb_get(client, "/search/multi", {"query": query, "language": lang})
            results = [r for r in res.get("results", []) if r.get("media_type") in ("movie", "tv")]
        else:
            res = await _tmdb_get(client, "/trending/all/week", {"language": lang})
            results = [r for r in res.get("results", []) if r.get("media_type") in ("movie", "tv")]
    except Exception as exc:
        return {"source": "tmdb", "imported": [], "updated": 0, "episodes_added": 0, "transcode_queued": 0, "errors": [str(exc)]}

    for item in results[:limit]:
        mtype = "series" if item.get("media_type") == "tv" else "movie"
        tmdb_kind = "tv" if mtype == "series" else "movie"
        tmdb_id = item.get("id")
        if not tmdb_id:
            continue
        try:
            detail = await _tmdb_get(
                client,
                f"/{tmdb_kind}/{tmdb_id}",
                {"language": lang, "append_to_response": "videos,credits"},
            )
            title = (detail.get("title") or detail.get("name") or "").strip()
            if not title:
                continue
            slug = slugify(title)

            # Extract official YouTube trailer (fallback to en-US videos if localized empty)
            videos = (detail.get("videos") or {}).get("results") or []
            if not videos and lang != "en-US":
                en_vids = await _tmdb_get(client, f"/{tmdb_kind}/{tmdb_id}/videos", {"language": "en-US"})
                videos = en_vids.get("results") or []

            trailer_url = None
            for preferred_type in ("Trailer", "Teaser"):
                for v in videos:
                    if v.get("site") == "YouTube" and v.get("type") == preferred_type and v.get("key"):
                        trailer_url = f"https://www.youtube.com/watch?v={v['key']}"
                        break
                if trailer_url:
                    break

            poster_path = detail.get("poster_path")
            backdrop_path = detail.get("backdrop_path")
            poster_key = await _fetch_and_store_image(
                client,
                f"https://image.tmdb.org/t/p/w500{poster_path}" if poster_path else None,
                f"posters/tmdb-{slug}.jpg",
                max_size=(600, 900),
            )
            backdrop_key = await _fetch_and_store_image(
                client,
                f"https://image.tmdb.org/t/p/w1280{backdrop_path}" if backdrop_path else None,
                f"posters/tmdb-{slug}-backdrop.jpg",
                max_size=(1280, 720),
            )

            credits = detail.get("credits") or {}
            actors = [c["name"] for c in (credits.get("cast") or [])[:8] if c.get("name")]
            directors = [
                c["name"]
                for c in (credits.get("crew") or [])
                if c.get("job") in ("Director", "Executive Producer") and c.get("name")
            ][:3]

            genres = [g["name"] for g in (detail.get("genres") or []) if g.get("name")] or ["Drama"]
            runtime_min = detail.get("runtime") or (
                (detail.get("episode_run_time") or [45])[0] if mtype == "series" else 110
            )
            release_date = detail.get("release_date") or detail.get("first_air_date")
            vote = detail.get("vote_average")

            doc = {
                "slug": slug,
                "title": title,
                "media_type": mtype,
                "description": (detail.get("overview") or f"{title} — imported from TMDB.").strip(),
                "release_year": _extract_year(release_date),
                "genres": genres[:4],
                "rating": round(float(vote), 1) if vote else None,
                "duration_sec": int(runtime_min or 100) * 60,
                "poster_key": poster_key,
                "backdrop_key": backdrop_key or poster_key,
                "trailer_url": trailer_url,
                "actors": actors,
                "directors": directors,
                "seasons_count": int(detail.get("number_of_seasons") or 0),
                "source": "tmdb",
            }
            _, is_new = await asyncio.to_thread(_upsert_movie, db, doc)
            if is_new:
                imported.append({"title": title, "slug": slug, "media_type": mtype, "source": "tmdb"})
            else:
                updated += 1
        except Exception as exc:
            errors.append(f"tmdb:{tmdb_id}: {exc}")

    return {
        "source": "tmdb",
        "imported": imported,
        "updated": updated,
        "episodes_added": 0,
        "transcode_queued": 0,
        "errors": errors,
    }


# ---------------------------------------------------------------------------
# Public Orchestrators (called by FastAPI endpoints)
# ---------------------------------------------------------------------------
def get_available_sources() -> list[dict[str, Any]]:
    return [
        {
            "id": "tvmaze",
            "name": "TVmaze",
            "kind": "TV Series, Seasons, Episodes & Posters",
            "requires_key": False,
            "configured": True,
        },
        {
            "id": "kinocheck",
            "name": "KinoCheck",
            "kind": "Official HD Movie & Series Trailers",
            "requires_key": False,
            "configured": True,
        },
        {
            "id": "archive",
            "name": "Internet Archive",
            "kind": "Public-Domain Full Movies (+ Auto FFmpeg HLS)",
            "requires_key": False,
            "configured": True,
        },
        {
            "id": "tmdb",
            "name": "TMDB",
            "kind": "Global Movies, Series, HD Posters & FA/EN Metadata",
            "requires_key": True,
            "configured": tmdb_configured(),
        },
    ]


async def sync_catalog(
    db: Database,
    consumers: AsyncRabbitConsumers | None,
    source: str = "all",
    query: str | None = None,
    limit: int = 5,
    ingest_video: bool = False,
    lang: str = "en-US",
) -> dict[str, Any]:
    safe_limit = max(1, min(int(limit or 5), 15))
    clean_query = (query or "").strip() or None
    src = (source or "all").strip().lower()

    async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        results: list[dict[str, Any]] = []
        if src == "all":
            per_src = max(2, safe_limit // 2)
            r_tv, r_kc, r_ia = await asyncio.gather(
                import_from_tvmaze(db, client, query=clean_query, limit=per_src),
                import_from_kinocheck(db, client, query=clean_query, limit=per_src),
                import_from_archive(
                    db, client, consumers=consumers, query=clean_query, limit=max(2, per_src // 2), ingest_video=ingest_video
                ),
            )
            results = [r_tv, r_kc, r_ia]
            if tmdb_configured():
                results.append(await import_from_tmdb(db, client, query=clean_query, limit=per_src, lang=lang))
        elif src == "tvmaze":
            results = [await import_from_tvmaze(db, client, query=clean_query, limit=safe_limit)]
        elif src == "kinocheck":
            results = [await import_from_kinocheck(db, client, query=clean_query, limit=safe_limit)]
        elif src == "archive":
            results = [
                await import_from_archive(
                    db, client, consumers=consumers, query=clean_query, limit=safe_limit, ingest_video=ingest_video
                )
            ]
        elif src == "tmdb":
            results = [await import_from_tmdb(db, client, query=clean_query, limit=safe_limit, lang=lang)]
        else:
            return {"error": f"Unknown source '{source}'. Use all, tvmaze, kinocheck, archive, or tmdb."}

    all_imported = [m for r in results for m in r["imported"]]
    total_updated = sum(r["updated"] for r in results)
    total_episodes = sum(r["episodes_added"] for r in results)
    total_transcode = sum(r["transcode_queued"] for r in results)
    all_errors = [e for r in results for e in r["errors"]]

    await asyncio.to_thread(
        db["activity_logs"].insert_one,
        {
            "request_id": request_id_var.get("-"),
            "event_type": "CATALOG_SYNC",
            "username": "importer",
            "movie_id": None,
            "details": f"source={src} imported={len(all_imported)} updated={total_updated} episodes={total_episodes} transcode={total_transcode}",
            "created_at": datetime.now(timezone.utc),
        },
    )

    return {
        "source": src,
        "imported_count": len(all_imported),
        "updated_count": total_updated,
        "episodes_added": total_episodes,
        "transcode_queued": total_transcode,
        "imported": all_imported,
        "errors": all_errors,
    }


async def enrich_missing_trailers(db: Database, limit: int = 10) -> dict[str, Any]:
    """Backfills missing trailer_url and/or poster_key for existing MongoDB titles using KinoCheck & TMDB."""
    safe_limit = max(1, min(int(limit or 10), 25))
    cursor = db["movies"].find(
        {"$or": [{"trailer_url": None}, {"trailer_url": ""}, {"poster_key": None}]},
        {"_id": 1, "slug": 1, "title": 1, "media_type": 1, "trailer_url": 1, "poster_key": 1},
    ).limit(safe_limit)
    targets = list(cursor)

    enriched: list[dict[str, Any]] = []
    async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        for m in targets:
            updates: dict[str, Any] = {}
            yt_url, thumb = await _lookup_kinocheck_trailer(
                client, m["title"], media_type=m.get("media_type", "movie")
            )
            if yt_url and not m.get("trailer_url"):
                updates["trailer_url"] = yt_url
            if thumb and not m.get("poster_key"):
                pkey = await _fetch_and_store_image(
                    client, thumb, f"posters/enriched-{m['slug']}.jpg", max_size=(960, 540)
                )
                if pkey:
                    updates["poster_key"] = pkey
                    updates["backdrop_key"] = pkey

            if updates:
                updates["updated_at"] = datetime.now(timezone.utc)
                await asyncio.to_thread(db["movies"].update_one, {"_id": m["_id"]}, {"$set": updates})
                enriched.append({"slug": m["slug"], "title": m["title"], "fields": list(updates.keys())})

    return {
        "checked": len(targets),
        "enriched_count": len(enriched),
        "enriched": enriched,
    }
