import io
import logging
from celery import shared_task
from django.core.files.base import ContentFile
from PIL import Image

logger = logging.getLogger(__name__)


def dispatch_task(task, *args, **kwargs):
    """Enqueue a Celery task onto RabbitMQ without crashing the web request if the broker is down."""
    try:
        return task.delay(*args, **kwargs)
    except Exception:
        logger.warning("Failed to dispatch Celery task %s to RabbitMQ", task.name, exc_info=True)
        return None


@shared_task(bind=True, autoretry_for=(Exception,), retry_backoff=True, max_retries=3)
def log_activity_event(self, event_type: str, username: str = "", movie_title: str = "", details: str = ""):
    """Persist an application event asynchronously into MongoDB."""
    from .models import ActivityLog

    entry = ActivityLog.objects.create(
        event_type=event_type,
        username=username,
        movie_title=movie_title,
        details=details,
    )
    logger.info("Logged activity event %s (%s)", event_type, entry.pk)
    return str(entry.pk)


@shared_task(bind=True, autoretry_for=(Exception,), retry_backoff=True, max_retries=3)
def optimize_movie_poster(self, movie_id: str, max_size: tuple[int, int] = (800, 1200)):
    """Download a movie poster from MinIO/storage, resize/optimize it with Pillow, and re-upload."""
    from .models import ActivityLog, Movie

    movie = Movie.objects.filter(pk=movie_id).first()
    if not movie or not movie.poster:
        return "skipped"

    with movie.poster.open("rb") as f:
        raw_bytes = f.read()

    img = Image.open(io.BytesIO(raw_bytes))
    orig_size = img.size
    if orig_size[0] <= max_size[0] and orig_size[1] <= max_size[1] and len(raw_bytes) <= 350_000:
        return "already_optimized"

    if img.mode in ("RGBA", "P"):
        img = img.convert("RGB")
    img.thumbnail(max_size, Image.Resampling.LANCZOS)

    buffer = io.BytesIO()
    img.save(buffer, format="JPEG", quality=85, optimize=True)
    optimized_bytes = buffer.getvalue()

    if len(optimized_bytes) < len(raw_bytes):
        poster_name = movie.poster.name.rsplit("/", 1)[-1]
        if not poster_name.lower().endswith((".jpg", ".jpeg")):
            poster_name = f"{poster_name.rsplit('.', 1)[0]}.jpg"
        movie.poster.save(poster_name, ContentFile(optimized_bytes), save=True)
        ActivityLog.objects.create(
            event_type="POSTER_OPTIMIZED",
            movie_title=movie.title,
            details=f"Resized {orig_size} -> {img.size} ({len(raw_bytes)}B -> {len(optimized_bytes)}B)",
        )
        return "optimized"

    return "no_reduction"
