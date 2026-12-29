import json
import logging
import mimetypes
import re
import sqlite3
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from botocore.exceptions import ClientError
from pymongo.database import Database

from . import config
from .transcoder import (
    generate_5s_muted_preview,
    generate_multi_bitrate_hls,
    get_s3_client,
    upload_hls_tree,
)

logger = logging.getLogger("vesper.seeder")

SERIES_TITLES = {
    "Breaking Bad": [
        (1, 1, "Pilot", "A struggling chemistry teacher turns to an extraordinary partnership after a life-changing diagnosis.", 3480),
        (1, 2, "Cat's in the Bag...", "Walt and Jesse attempt to tie up loose ends in the desert outside Albuquerque.", 2880),
        (1, 3, "...And the Bag's in the River", "Walt faces an agonizing choice while Skyler grows suspicious of his absences.", 2900),
        (2, 1, "Seven Thirty-Seven", "Walt and Jesse realize the true danger of working for a volatile distributor.", 2850),
        (2, 2, "Grilled", "A sudden disappearance sends Hank searching across the New Mexico desert.", 2940),
    ],
    "Friends": [
        (1, 1, "The One Where Monica Gets a Roommate", "Rachel flees her wedding and reconnects with her childhood friend Monica at Central Perk.", 1380),
        (1, 2, "The One with the Sonogram at the End", "Ross gets surprising news while Monica panics ahead of dinner with her parents.", 1350),
        (2, 1, "The One with Ross's New Girlfriend", "Rachel waits at the airport for Ross, unaware he is not returning alone.", 1360),
    ],
    "The Office": [
        (1, 1, "Pilot", "A documentary crew arrives at Dunder Mifflin Scranton as downsizing rumors swirl.", 1380),
        (1, 2, "Diversity Day", "Michael insists on running his own workshop after corporate visits the branch.", 1340),
        (2, 1, "The Dundies", "Michael hosts his annual awards ceremony at the local Chili's.", 1320),
    ],
}


def slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s or "title"


def ensure_minio_bucket():
    s3 = get_s3_client()
    bucket = config.MINIO_BUCKET_NAME
    try:
        s3.head_bucket(Bucket=bucket)
    except ClientError:
        s3.create_bucket(Bucket=bucket)
        logger.info("Created MinIO bucket '%s'", bucket)

    # Public-read ONLY for posters, muted previews, and HLS playlists/segments (raw/* stays private!)
    policy = {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Principal": {"AWS": ["*"]},
                "Action": ["s3:GetObject"],
                "Resource": [
                    f"arn:aws:s3:::{bucket}/posters/*",
                    f"arn:aws:s3:::{bucket}/previews/*",
                    f"arn:aws:s3:::{bucket}/hls/*",
                ],
            }
        ],
    }
    s3.put_bucket_policy(Bucket=bucket, Policy=json.dumps(policy))
    return s3


def _generate_sample_cinema_hls_and_preview(s3, media_id: str, title: str, kind: str = "movie") -> tuple[str, str]:
    """Creates a clean 6s twilight demo clip using FFmpeg, transcodes to multi-bitrate HLS + <500KB 5s preview."""
    with tempfile.TemporaryDirectory(prefix="vesper_demo_") as tmp:
        tmp_dir = Path(tmp)
        raw_mp4 = tmp_dir / "demo.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=1280x720:rate=24:duration=6",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=220:duration=6",
                "-vf",
                "eq=brightness=-0.12:saturation=1.25,hue=h=25",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-shortest",
                str(raw_mp4),
            ],
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

        hls_dir = tmp_dir / "hls"
        generate_multi_bitrate_hls(raw_mp4, hls_dir, media_id=media_id, encrypt=False)
        hls_prefix = f"hls/{kind}s/{media_id}"
        upload_hls_tree(s3, hls_dir, hls_prefix)

        preview_mp4 = tmp_dir / "teaser.mp4"
        sz = generate_5s_muted_preview(raw_mp4, preview_mp4)
        preview_key = f"previews/{kind}s/{media_id}/teaser.mp4"
        s3.put_object(
            Bucket=config.MINIO_BUCKET_NAME,
            Key=preview_key,
            Body=preview_mp4.read_bytes(),
            ContentType="video/mp4",
        )
        logger.info("Seeded sample HLS + %dB 5s preview for '%s'", sz, title)
        return f"{hls_prefix}/master.m3u8", preview_key


def seed_catalog(db: Database, s3):
    if not config.AUTO_SEED_FROM_SQLITE:
        return
    if db["movies"].count_documents({}) > 0:
        logger.info("MongoDB 'movies' collection already seeded.")
        return

    sqlite_path: Path = config.SEED_SQLITE_PATH
    if not sqlite_path.exists():
        logger.warning("SQLite seed file missing at %s", sqlite_path)
        return

    conn = sqlite3.connect(str(sqlite_path))
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()
    now = datetime.now(timezone.utc)

    try:
        actors_by_id = {r["id"]: r["name"] for r in cur.execute("SELECT id, name FROM netflix_actor")}
        directors_by_id = {r["id"]: r["name"] for r in cur.execute("SELECT id, name FROM netflix_director")}

        movie_actors: dict[int, list[str]] = {}
        for r in cur.execute("SELECT movie_id, actor_id FROM netflix_movie_actors"):
            if r["actor_id"] in actors_by_id:
                movie_actors.setdefault(r["movie_id"], []).append(actors_by_id[r["actor_id"]])

        movie_directors: dict[int, list[str]] = {}
        for r in cur.execute("SELECT movie_id, director_id FROM netflix_movie_directors"):
            if r["director_id"] in directors_by_id:
                movie_directors.setdefault(r["movie_id"], []).append(directors_by_id[r["director_id"]])

        inserted = 0
        episodes_inserted = 0
        for row in cur.execute(
            "SELECT id, title, description, poster, year, genre, trailer_url, imdb_rating FROM netflix_movie ORDER BY id"
        ):
            title = row["title"]
            slug = slugify(title)
            is_series = title in SERIES_TITLES
            raw_genres = [g.strip() for g in re.split(r"[,/]", row["genre"] or "") if g.strip()]

            poster_key = None
            if row["poster"]:
                local_file = config.SEED_MEDIA_DIR / row["poster"]
                if local_file.exists():
                    safe_name = local_file.name.replace(" ", "_")
                    poster_key = f"posters/{safe_name}"
                    ctype, _ = mimetypes.guess_type(str(local_file))
                    s3.put_object(
                        Bucket=config.MINIO_BUCKET_NAME,
                        Key=poster_key,
                        Body=local_file.read_bytes(),
                        ContentType=ctype or "image/jpeg",
                    )

            seasons_count = (
                len({ep[0] for ep in SERIES_TITLES[title]}) if is_series else 0
            )
            doc = {
                "slug": slug,
                "title": title,
                "media_type": "series" if is_series else "movie",
                "description": row["description"],
                "release_year": int(row["year"]),
                "genres": raw_genres or ["Drama"],
                "rating": float(row["imdb_rating"]) if row["imdb_rating"] is not None else None,
                "duration_sec": 3000 if is_series else 8400,
                "poster_key": poster_key,
                "backdrop_key": poster_key,
                "trailer_url": row["trailer_url"],
                "raw_video_key": None,
                "hls_master_key": None,
                "hls_key_hex": None,
                "preview_clip_key": None,
                "media_status": "pending",
                "transcode_job_id": None,
                "actors": movie_actors.get(row["id"], []),
                "directors": movie_directors.get(row["id"], []),
                "seasons_count": seasons_count,
                "featured": title == "Interstellar",
                "created_at": now,
                "updated_at": now,
            }
            res = db["movies"].insert_one(doc)
            movie_oid = res.inserted_id
            inserted += 1

            # Seed sample HLS & 5s preview for Interstellar so hls.js & Screening Room video work immediately
            if config.ENABLE_SAMPLE_HLS_SEED and title == "Interstellar":
                try:
                    hls_key, prev_key = _generate_sample_cinema_hls_and_preview(
                        s3, str(movie_oid), title, kind="movie"
                    )
                    db["movies"].update_one(
                        {"_id": movie_oid},
                        {
                            "$set": {
                                "hls_master_key": hls_key,
                                "preview_clip_key": prev_key,
                                "media_status": "ready",
                            }
                        },
                    )
                except Exception:
                    logger.exception("Optional sample HLS seed failed")

            if is_series:
                for season_num, ep_num, ep_title, ep_desc, ep_dur in SERIES_TITLES[title]:
                    ep_doc = {
                        "movie_id": movie_oid,
                        "season_number": season_num,
                        "episode_number": ep_num,
                        "title": ep_title,
                        "description": ep_desc,
                        "duration_sec": ep_dur,
                        "still_key": poster_key,
                        "raw_video_key": None,
                        "hls_master_key": None,
                        "hls_key_hex": None,
                        "preview_clip_key": None,
                        "media_status": "pending",
                        "transcode_job_id": None,
                    }
                    ep_res = db["episodes"].insert_one(ep_doc)
                    episodes_inserted += 1
                    if (
                        config.ENABLE_SAMPLE_HLS_SEED
                        and title == "Breaking Bad"
                        and season_num == 1
                        and ep_num == 1
                    ):
                        try:
                            hls_key, prev_key = _generate_sample_cinema_hls_and_preview(
                                s3, str(ep_res.inserted_id), f"{title} S1E1", kind="episode"
                            )
                            db["episodes"].update_one(
                                {"_id": ep_res.inserted_id},
                                {
                                    "$set": {
                                        "hls_master_key": hls_key,
                                        "preview_clip_key": prev_key,
                                        "media_status": "ready",
                                    }
                                },
                            )
                        except Exception:
                            logger.exception("Optional episode HLS seed failed")

        logger.info("Seeded %d titles and %d series episodes into MongoDB.", inserted, episodes_inserted)
    finally:
        conn.close()


def seed_news(db: Database):
    if db["news"].count_documents({}) > 0:
        return
    movies = {m["title"]: m for m in db["movies"].find({}, {"title": 1, "slug": 1, "poster_key": 1})}
    now = datetime.now(timezone.utc)
    stories = [
        (
            "Interstellar",
            "Interstellar returns to IMAX 70mm screens for anniversary run",
            "Dec 28",
            "Cinema",
            [
                "Christopher Nolan's cosmic odyssey returns to giant-format theaters after dusk with newly struck 70mm prints.",
                "Fans can revisit Cooper's voyage across the wormhole alongside Hans Zimmer's organ score in full theatrical range.",
            ],
        ),
        (
            "Dune: Part Two",
            "Dune: Part Two sweeps technical craft honors",
            "Dec 24",
            "Awards",
            [
                "Denis Villeneuve's desert epic led the season's craft nominations for cinematography, sound design, and visual effects.",
                "Production designers highlighted how twilight shoots shaped the film's amber-and-indigo palette.",
            ],
        ),
        (
            "Breaking Bad",
            "Breaking Bad remastered in adaptive HLS for late-night marathons",
            "Dec 22",
            "Series",
            [
                "Every season of Albuquerque's legendary crime drama is now organized with seamless episode switching and watch progress sync.",
                "Host a live Watch Party with friends to experience key episodes in lockstep.",
            ],
        ),
        (
            "Inception",
            "Five mind-bending films for long winter nights",
            "Dec 20",
            "Lists",
            [
                "Start with layered dream heists in Inception, then drift through memory puzzles like Memento and Shutter Island.",
                "Our late-night curation blends crisp mystery, atmospheric sci-fi, and twists that reward a second viewing.",
            ],
        ),
        (
            "Blade Runner 2049",
            "Why neon-noir cinematography still defines modern sci-fi",
            "Dec 17",
            "Features",
            [
                "From rain-soaked skylines to amber dust storms, Blade Runner 2049 set a benchmark for visual world-building.",
                "We revisit how silhouettes, moving projector beams, and reflections tell stories without dialogue.",
            ],
        ),
        (
            "The Dark Knight",
            "Midnight screening series opens with The Dark Knight",
            "Dec 10",
            "Festivals",
            [
                "Vesper's winter screening room kicks off with Gotham's finest crime-thriller and a retrospective on neo-noir cinema.",
                "Save it to your watchlist or ask the Film Assistant for similar dark thrillers.",
            ],
        ),
    ]
    docs = []
    for m_title, title, date_label, category, paragraphs in stories:
        m = movies.get(m_title)
        docs.append(
            {
                "slug": slugify(title),
                "title": title,
                "date_label": date_label,
                "category": category,
                "movie_id": m["_id"] if m else None,
                "movie_slug": m["slug"] if m else None,
                "poster_key": m.get("poster_key") if m else None,
                "paragraphs": paragraphs,
                "published_at": now,
            }
        )
    if docs:
        db["news"].insert_many(docs)
        logger.info("Seeded %d news stories into MongoDB.", len(docs))


def run_startup_init(db: Database):
    s3 = ensure_minio_bucket()
    seed_catalog(db, s3)
    seed_news(db)
