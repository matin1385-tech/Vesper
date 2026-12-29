from django.db import models
from django.contrib.auth.models import User
from django.core.validators import MinValueValidator, MaxValueValidator

# Create your models here.
class Actor(models.Model):
    name = models.CharField(max_length=200)
    birth_year = models.IntegerField(blank=True, null=True)

    def __str__(self):
        return self.name

class Director(models.Model):
    name = models.CharField(max_length=200)
    birth_year = models.IntegerField(blank=True, null=True)

    def __str__(self):
        return self.name

class Movie(models.Model):
    title = models.CharField(max_length=200)
    description = models.TextField()
    poster = models.ImageField(upload_to='netflix/images/', blank=True, null=True)
    year = models.IntegerField()
    genre = models.CharField(max_length=100)
    trailer_url = models.URLField(blank=True, null=True)
    imdb_rating = models.FloatField(
        blank=True,
        null=True,
        validators=[MinValueValidator(0.0), MaxValueValidator(10.0)],
    )
    actors = models.ManyToManyField(Actor, blank=True, related_name="movies")
    directors = models.ManyToManyField(Director, blank=True, related_name="movies")

    def __str__(self):
        return self.title

class Watchlist(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="watchlist")
    movie = models.ForeignKey(Movie, on_delete=models.CASCADE, related_name="in_watchlists")

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "movie"], name="unique_user_movie_watchlist")
        ]

    def __str__(self):
        return f"{self.user.username} → {self.movie.title}"


class ActivityLog(models.Model):
    event_type = models.CharField(max_length=64)
    username = models.CharField(max_length=150, blank=True)
    movie_title = models.CharField(max_length=200, blank=True)
    details = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"[{self.event_type}] {self.username or 'system'} {self.movie_title}".strip()


