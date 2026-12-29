from unittest.mock import patch

from django.contrib import admin
from django.contrib.auth.models import User
from django.db import IntegrityError
from django.test import TestCase, override_settings
from django.urls import reverse

from .models import ActivityLog, Actor, Director, Movie, Watchlist
from .tasks import log_activity_event


@override_settings(
    USE_MINIO=False,
    CELERY_TASK_ALWAYS_EAGER=True,
    STORAGES={
        "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    },
)
class MyFlixTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="alice",
            email="alice@example.com",
            password="StrongPassword123!",
        )
        self.actor = Actor.objects.create(name="Leonardo DiCaprio", birth_year=1974)
        self.director = Director.objects.create(name="Christopher Nolan", birth_year=1970)
        self.movie = Movie.objects.create(
            title="Inception",
            description="A mind-bending thriller.",
            year=2010,
            genre="Sci-Fi",
            trailer_url="https://www.youtube.com/watch?v=YoHD9XEInc0",
            imdb_rating=8.8,
        )
        self.movie.actors.add(self.actor)
        self.movie.directors.add(self.director)

        self.movie_no_media = Movie.objects.create(
            title="Minimal Film",
            description="No poster or trailer.",
            year=2024,
            genre="Drama",
            imdb_rating=0.0,
        )

    def test_health_check(self):
        response = self.client.get(reverse("health_check"))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "mongodb": True})

    def test_index_renders_movies_and_correct_default_poster(self):
        response = self.client.get(reverse("index"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Inception")
        self.assertContains(response, "netflix/images/default.jpg")
        self.assertNotContains(response, 'src="/static/images/default.jpg"')

    def test_movie_detail_with_and_without_trailer_and_invalid_objectid(self):
        response = self.client.get(reverse("movie_detail", args=[self.movie.id]))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Play Trailer")
        self.assertContains(response, "Leonardo DiCaprio")
        self.assertContains(response, "Christopher Nolan")

        response_no_media = self.client.get(
            reverse("movie_detail", args=[self.movie_no_media.id])
        )
        self.assertEqual(response_no_media.status_code, 200)
        self.assertNotContains(response_no_media, "Play Trailer")
        self.assertContains(response_no_media, "0.0/10")

        response_invalid = self.client.get(reverse("movie_detail", args=["not-a-valid-objectid"]))
        self.assertEqual(response_invalid.status_code, 404)

    def test_login_required_redirects_to_login_url(self):
        response = self.client.get(reverse("watchlist"))
        self.assertRedirects(
            response,
            f"{reverse('login')}?next={reverse('watchlist')}",
        )

    def test_watchlist_renders_movie_without_poster(self):
        self.client.force_login(self.user)
        Watchlist.objects.create(user=self.user, movie=self.movie_no_media)
        response = self.client.get(reverse("watchlist"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Minimal Film")
        self.assertContains(response, "netflix/images/default.jpg")

    def test_watchlist_mutations_require_post_and_log_activity(self):
        self.client.force_login(self.user)

        self.assertEqual(
            self.client.get(reverse("add_to_watchlist", args=[self.movie.id])).status_code,
            405,
        )
        self.assertEqual(
            self.client.get(reverse("remove_from_watchlist", args=[self.movie.id])).status_code,
            405,
        )

        with patch("netflix.views.dispatch_task") as mock_dispatch:
            add_resp = self.client.post(reverse("add_to_watchlist", args=[self.movie.id]))
            self.assertRedirects(add_resp, reverse("watchlist"))
            self.assertTrue(Watchlist.objects.filter(user=self.user, movie=self.movie).exists())
            mock_dispatch.assert_called_once()

        detail_resp = self.client.get(reverse("movie_detail", args=[self.movie.id]))
        self.assertContains(detail_resp, "Remove from Watchlist")

        with patch("netflix.views.dispatch_task") as mock_dispatch:
            rem_resp = self.client.post(reverse("remove_from_watchlist", args=[self.movie.id]))
            self.assertRedirects(rem_resp, reverse("watchlist"))
            self.assertFalse(Watchlist.objects.filter(user=self.user, movie=self.movie).exists())
            mock_dispatch.assert_called_once()

    def test_celery_activity_log_task_persists_to_mongodb(self):
        log_activity_event(
            event_type="WATCHLIST_ADDED",
            username="alice",
            movie_title="Inception",
            details="test",
        )
        self.assertTrue(
            ActivityLog.objects.filter(
                event_type="WATCHLIST_ADDED",
                username="alice",
                movie_title="Inception",
            ).exists()
        )

    def test_watchlist_unique_constraint(self):
        Watchlist.objects.create(user=self.user, movie=self.movie)
        with self.assertRaises(IntegrityError):
            Watchlist.objects.create(user=self.user, movie=self.movie)

    def test_logout_requires_post(self):
        self.client.force_login(self.user)
        self.assertEqual(self.client.get(reverse("logout")).status_code, 405)
        resp = self.client.post(reverse("logout"))
        self.assertRedirects(resp, reverse("index"))

    def test_login_invalid_credentials_displays_error_message(self):
        response = self.client.post(
            reverse("login"),
            {"username": "alice", "password": "wrong-password"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Invalid username or password.")

    def test_login_respects_safe_next_and_blocks_external_next(self):
        response = self.client.post(
            reverse("login"),
            {
                "username": "alice",
                "password": "StrongPassword123!",
                "next": reverse("watchlist"),
            },
        )
        self.assertRedirects(response, reverse("watchlist"))

        self.client.logout()
        response_evil = self.client.post(
            reverse("login"),
            {
                "username": "alice",
                "password": "StrongPassword123!",
                "next": "https://evil.example.com/phish",
            },
        )
        self.assertRedirects(response_evil, reverse("index"))

    def test_register_rejects_duplicate_email_case_insensitive(self):
        response = self.client.post(
            reverse("register"),
            {
                "username": "bob",
                "email": "ALICE@example.com",
                "password1": "StrongPassword123!",
                "password2": "StrongPassword123!",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "An account with this email already exists.")
        self.assertFalse(User.objects.filter(username="bob").exists())

    def test_all_models_registered_in_admin(self):
        for model in (Movie, Actor, Director, Watchlist, ActivityLog):
            self.assertIn(model, admin.site._registry)
