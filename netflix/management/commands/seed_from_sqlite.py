import sqlite3
from pathlib import Path

from django.conf import settings
from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand

from netflix.models import Actor, Director, Movie


class Command(BaseCommand):
    help = "Seed MongoDB and MinIO from the legacy db.sqlite3 database and local media/ folder."

    def add_arguments(self, parser):
        parser.add_argument(
            "--if-empty",
            action="store_true",
            help="Skip seeding if MongoDB already contains movies.",
        )
        parser.add_argument(
            "--sqlite-path",
            default=str(Path(settings.BASE_DIR) / "db.sqlite3"),
            help="Path to the legacy SQLite database file.",
        )

    def handle(self, *args, **options):
        if options["if_empty"] and Movie.objects.exists():
            self.stdout.write("MongoDB already has movies; skipping seed.")
            return

        sqlite_path = Path(options["sqlite_path"])
        if not sqlite_path.exists():
            self.stdout.write(self.style.WARNING(f"SQLite file not found at {sqlite_path}; skipping seed."))
            return

        media_dir = Path(settings.BASE_DIR) / "media"
        conn = sqlite3.connect(str(sqlite_path))
        conn.row_factory = sqlite3.Row
        cur = conn.cursor()

        try:
            actor_map = {}
            for row in cur.execute("SELECT id, name, birth_year FROM netflix_actor"):
                actor, _ = Actor.objects.get_or_create(
                    name=row["name"],
                    defaults={"birth_year": row["birth_year"]},
                )
                actor_map[row["id"]] = actor

            director_map = {}
            for row in cur.execute("SELECT id, name, birth_year FROM netflix_director"):
                director, _ = Director.objects.get_or_create(
                    name=row["name"],
                    defaults={"birth_year": row["birth_year"]},
                )
                director_map[row["id"]] = director

            movie_map = {}
            created_movies = 0
            uploaded_posters = 0
            for row in cur.execute(
                "SELECT id, title, description, poster, year, genre, trailer_url, imdb_rating FROM netflix_movie"
            ):
                movie, created = Movie.objects.get_or_create(
                    title=row["title"],
                    year=row["year"],
                    defaults={
                        "description": row["description"],
                        "genre": row["genre"],
                        "trailer_url": row["trailer_url"],
                        "imdb_rating": row["imdb_rating"],
                    },
                )
                if created:
                    created_movies += 1

                poster_rel = row["poster"]
                if poster_rel and not movie.poster:
                    local_poster = media_dir / poster_rel
                    if local_poster.exists():
                        filename = local_poster.name
                        movie.poster.save(filename, ContentFile(local_poster.read_bytes()), save=True)
                        uploaded_posters += 1

                movie_map[row["id"]] = movie

            for row in cur.execute("SELECT movie_id, actor_id FROM netflix_movie_actors"):
                movie = movie_map.get(row["movie_id"])
                actor = actor_map.get(row["actor_id"])
                if movie and actor:
                    movie.actors.add(actor)

            for row in cur.execute("SELECT movie_id, director_id FROM netflix_movie_directors"):
                movie = movie_map.get(row["movie_id"])
                director = director_map.get(row["director_id"])
                if movie and director:
                    movie.directors.add(director)
        finally:
            conn.close()

        self.stdout.write(
            self.style.SUCCESS(
                f"Seed complete: {len(actor_map)} actors, {len(director_map)} directors, "
                f"{created_movies} new movies, {uploaded_posters} posters uploaded to storage."
            )
        )
