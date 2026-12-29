from django.shortcuts import render, get_object_or_404, redirect
from django.contrib.auth import login, authenticate, logout
from django.contrib.auth.decorators import login_required
from django.contrib import messages
from django.core.exceptions import ValidationError
from django.db import connection
from django.http import Http404, JsonResponse
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.http import require_POST

from .models import Movie, Watchlist
from .forms import RegisterForm, LoginForm
from .tasks import dispatch_task, log_activity_event


def _get_movie_or_404(movie_id, queryset=None):
    qs = queryset if queryset is not None else Movie.objects.all()
    try:
        return get_object_or_404(qs, pk=movie_id)
    except (ValueError, ValidationError):
        raise Http404("Movie not found.")


def health_check(request):
    try:
        connection.ensure_connection()
        db_ok = True
    except Exception:
        db_ok = False
    status_code = 200 if db_ok else 503
    return JsonResponse({"status": "ok" if db_ok else "degraded", "mongodb": db_ok}, status=status_code)


# Create your views here.
def index(request):
    movies = Movie.objects.all()
    return render(request, "netflix/index.html", {"movies": movies})


def movie_detail(request, movie_id):
    movie = _get_movie_or_404(movie_id)
    in_watchlist = False
    if request.user.is_authenticated:
        in_watchlist = Watchlist.objects.filter(user=request.user, movie=movie).exists()
    return render(
        request,
        "netflix/movie_detail.html",
        {"movie": movie, "in_watchlist": in_watchlist},
    )


@login_required
def watchlist(request):
    user_watchlist = Watchlist.objects.filter(user=request.user).select_related("movie")
    return render(request, "netflix/watchlist.html", {"watchlist": user_watchlist})


@login_required
@require_POST
def add_to_watchlist(request, movie_id):
    movie = _get_movie_or_404(movie_id)
    _, created = Watchlist.objects.get_or_create(user=request.user, movie=movie)
    if created:
        dispatch_task(
            log_activity_event,
            event_type="WATCHLIST_ADDED",
            username=request.user.username,
            movie_title=movie.title,
        )
        messages.success(request, f'"{movie.title}" added to your watchlist.')
    else:
        messages.info(request, f'"{movie.title}" is already in your watchlist.')
    return redirect("watchlist")


@login_required
@require_POST
def remove_from_watchlist(request, movie_id):
    movie = _get_movie_or_404(movie_id)
    deleted_count, _ = Watchlist.objects.filter(user=request.user, movie=movie).delete()
    if deleted_count:
        dispatch_task(
            log_activity_event,
            event_type="WATCHLIST_REMOVED",
            username=request.user.username,
            movie_title=movie.title,
        )
        messages.info(request, f'"{movie.title}" removed from your watchlist.')
    return redirect("watchlist")


# Register
def register_view(request):
    if request.user.is_authenticated:
        return redirect("index")
    if request.method == "POST":
        form = RegisterForm(request.POST)
        if form.is_valid():
            user = form.save()
            login(request, user)
            dispatch_task(
                log_activity_event,
                event_type="USER_REGISTERED",
                username=user.username,
                details=f"email={user.email}",
            )
            messages.success(request, f"Welcome, {user.username}!")
            return redirect("index")
    else:
        form = RegisterForm()
    return render(request, "netflix/register.html", {"form": form})


# Login
def login_view(request):
    if request.user.is_authenticated:
        return redirect("index")
    next_url = request.POST.get("next") or request.GET.get("next", "")
    if request.method == "POST":
        form = LoginForm(request.POST)
        if form.is_valid():
            username = form.cleaned_data["username"]
            password = form.cleaned_data["password"]
            user = authenticate(request, username=username, password=password)
            if user is not None:
                login(request, user)
                if next_url and url_has_allowed_host_and_scheme(
                    url=next_url,
                    allowed_hosts={request.get_host()},
                    require_https=request.is_secure(),
                ):
                    return redirect(next_url)
                return redirect("index")
            else:
                messages.error(request, "Invalid username or password.")
    else:
        form = LoginForm()
    return render(request, "netflix/login.html", {"form": form, "next": next_url})


# Logout
@require_POST
def logout_view(request):
    logout(request)
    messages.info(request, "You have been logged out.")
    return redirect("index")
