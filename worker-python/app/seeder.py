import json
import logging
import mimetypes
import sqlite3
from pathlib import Path

import boto3
from botocore.exceptions import ClientError
from pymongo.database import Database

from . import config

logger = logging.getLogger("shafaq.seeder")


def get_s3_client():
    return boto3.client(
        "s3",
        endpoint_url=config.MINIO_ENDPOINT_URL,
        aws_access_key_id=config.MINIO_ROOT_USER,
        aws_secret_access_key=config.MINIO_ROOT_PASSWORD,
        region_name="us-east-1",
    )


def ensure_minio_bucket():
    s3 = get_s3_client()
    bucket = config.MINIO_BUCKET_NAME
    try:
        s3.head_bucket(Bucket=bucket)
    except ClientError:
        s3.create_bucket(Bucket=bucket)
        logger.info("Created MinIO bucket '%s'", bucket)

    policy = {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Principal": {"AWS": ["*"]},
                "Action": ["s3:GetObject"],
                "Resource": [f"arn:aws:s3:::{bucket}/*"],
            }
        ],
    }
    s3.put_bucket_policy(Bucket=bucket, Policy=json.dumps(policy))
    logger.info("MinIO bucket '%s' ready with public-read policy", bucket)
    return s3


def seed_movies_from_sqlite(db: Database, s3):
    if not config.AUTO_SEED_FROM_SQLITE:
        return
    movies_col = db["movies"]
    if movies_col.count_documents({}) > 0:
        logger.info("MongoDB 'movies' collection already populated; skipping SQLite seed.")
        return

    sqlite_path: Path = config.SEED_SQLITE_PATH
    if not sqlite_path.exists():
        logger.warning("Seed SQLite database not found at %s", sqlite_path)
        return

    conn = sqlite3.connect(str(sqlite_path))
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    try:
        actors_by_id = {
            row["id"]: row["name"]
            for row in cur.execute("SELECT id, name FROM netflix_actor")
        }
        directors_by_id = {
            row["id"]: row["name"]
            for row in cur.execute("SELECT id, name FROM netflix_director")
        }

        movie_actors: dict[int, list[str]] = {}
        for row in cur.execute("SELECT movie_id, actor_id FROM netflix_movie_actors"):
            name = actors_by_id.get(row["actor_id"])
            if name:
                movie_actors.setdefault(row["movie_id"], []).append(name)

        movie_directors: dict[int, list[str]] = {}
        for row in cur.execute("SELECT movie_id, director_id FROM netflix_movie_directors"):
            name = directors_by_id.get(row["director_id"])
            if name:
                movie_directors.setdefault(row["movie_id"], []).append(name)

        inserted = 0
        uploaded = 0
        for row in cur.execute(
            "SELECT id, title, description, poster, year, genre, trailer_url, imdb_rating FROM netflix_movie ORDER BY id"
        ):
            poster_key = None
            poster_rel = row["poster"]
            if poster_rel:
                local_file = config.SEED_MEDIA_DIR / poster_rel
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
                    uploaded += 1

            doc = {
                "title": row["title"],
                "description": row["description"],
                "year": int(row["year"]),
                "genre": row["genre"],
                "poster_key": poster_key,
                "trailer_url": row["trailer_url"],
                "video_url": None,
                "imdb_rating": float(row["imdb_rating"]) if row["imdb_rating"] is not None else None,
                "actors": movie_actors.get(row["id"], []),
                "directors": movie_directors.get(row["id"], []),
                "featured": row["title"] == "Interstellar",
            }
            movies_col.insert_one(doc)
            inserted += 1

        logger.info("Seeded %d movies into MongoDB and uploaded %d posters to MinIO.", inserted, uploaded)
    finally:
        conn.close()


def seed_news(db: Database):
    news_col = db["news"]
    if news_col.count_documents({}) > 0:
        return

    movies_by_title = {
        m["title"]: m
        for m in db["movies"].find({}, {"title": 1, "poster_key": 1})
    }

    curated_stories = [
        (
            "Interstellar",
            "Interstellar returns to IMAX 70mm screens for anniversary run",
            "Dec 28",
            "Cinema",
            [
                "Christopher Nolan's cosmic odyssey returns to giant-format theaters after dusk with newly struck 70mm prints.",
                "Fans can revisit Cooper's voyage across the wormhole alongside Hans Zimmer's iconic organ score in full theatrical dynamic range.",
            ],
        ),
        (
            "Dune: Part Two",
            "Dune: Part Two sweeps technical craft honors",
            "Dec 24",
            "Awards",
            [
                "Denis Villeneuve's desert epic led the season's craft nominations for cinematography, sound design, and visual effects.",
                "Production designers highlighted how practical twilight shoots in the desert shaped the film's amber-and-indigo palette.",
            ],
        ),
        (
            "Inception",
            "Five mind-bending films for long winter nights",
            "Dec 20",
            "Lists",
            [
                "Start with layered dream heists in Inception, then drift through memory puzzles like Memento and Shutter Island.",
                "Our late-night curation blends crisp mystery, atmospheric sci-fi, and unforgettable twists that reward a second viewing.",
            ],
        ),
        (
            "Blade Runner 2049",
            "Why neon-noir cinematography still defines modern sci-fi",
            "Dec 17",
            "Features",
            [
                "From rain-soaked skylines to vast amber dust storms, Blade Runner 2049 set a benchmark for atmospheric world-building.",
                "We look back at how Roger Deakins used silhouettes, moving projector beams, and reflections to tell stories without dialogue.",
            ],
        ),
        (
            "Oppenheimer",
            "Inside the practical effects behind Oppenheimer's Trinity sequence",
            "Dec 14",
            "Craft",
            [
                "Shot on large-format film without CGI shortcuts, the biographical thriller captured fire, light, and tension entirely in-camera.",
                "Editors and sound mixers broke down how silence became the film's most dramatic instrument.",
            ],
        ),
        (
            "The Dark Knight",
            "Midnight screening series opens with The Dark Knight",
            "Dec 10",
            "Festivals",
            [
                "Shafaq's winter screening room kicks off with Gotham's finest crime-thriller, paired with a retrospective on neo-noir vigilantes.",
                "Viewers can add the film to their watchlist and explore related crime classics right from the screening room.",
            ],
        ),
    ]

    docs = []
    for movie_title, title, date_label, category, paragraphs in curated_stories:
        movie = movies_by_title.get(movie_title)
        docs.append(
            {
                "title": title,
                "date_label": date_label,
                "category": category,
                "movie_id": movie["_id"] if movie else None,
                "movie_title": movie_title if movie else None,
                "poster_key": movie.get("poster_key") if movie else None,
                "paragraphs": paragraphs,
            }
        )

    if docs:
        news_col.insert_many(docs)
        logger.info("Seeded %d film news stories into MongoDB.", len(docs))


def run_startup_init(db: Database):
    s3 = ensure_minio_bucket()
    seed_movies_from_sqlite(db, s3)
    seed_news(db)
