from django.contrib import admin
from .models import Movie, Actor, Director, Watchlist, ActivityLog
from .tasks import dispatch_task, optimize_movie_poster


@admin.register(Movie)
class MovieAdmin(admin.ModelAdmin):
    list_display = ("title", "year", "genre", "imdb_rating")
    search_fields = ("title", "genre")
    list_filter = ("genre", "year")
    filter_horizontal = ("actors", "directors")

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        if obj.poster and ("poster" in form.changed_data or not change):
            dispatch_task(optimize_movie_poster, str(obj.pk))


@admin.register(Actor)
class ActorAdmin(admin.ModelAdmin):
    list_display = ("name", "birth_year")
    search_fields = ("name",)


@admin.register(Director)
class DirectorAdmin(admin.ModelAdmin):
    list_display = ("name", "birth_year")
    search_fields = ("name",)


@admin.register(Watchlist)
class WatchlistAdmin(admin.ModelAdmin):
    list_display = ("user", "movie")
    search_fields = ("user__username", "movie__title")


@admin.register(ActivityLog)
class ActivityLogAdmin(admin.ModelAdmin):
    list_display = ("event_type", "username", "movie_title", "created_at")
    list_filter = ("event_type", "created_at")
    search_fields = ("username", "movie_title", "details")
    readonly_fields = ("event_type", "username", "movie_title", "details", "created_at")
