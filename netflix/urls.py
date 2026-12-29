from django.urls import path
from . import views

urlpatterns = [
    path("", views.index, name="index"),
    path("health/", views.health_check, name="health_check"),
    path("movie/<str:movie_id>/", views.movie_detail, name="movie_detail"),
    path("watchlist/", views.watchlist, name="watchlist"),
    path("watchlist/add/<str:movie_id>/", views.add_to_watchlist, name="add_to_watchlist"),
    path("watchlist/remove/<str:movie_id>/", views.remove_from_watchlist, name="remove_from_watchlist"),
    path("register/", views.register_view, name="register"),
    path("login/", views.login_view, name="login"),
    path("logout/", views.logout_view, name="logout"),
]
