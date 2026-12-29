#!/bin/sh
set -e

if [ "${RUN_INIT:-true}" = "true" ]; then
    echo "Applying MongoDB migrations..."
    python manage.py migrate --noinput

    echo "Ensuring MinIO bucket exists..."
    python manage.py init_minio_bucket

    echo "Collecting static files..."
    python manage.py collectstatic --noinput

    if [ "${AUTO_SEED_FROM_SQLITE:-True}" = "True" ] || [ "${AUTO_SEED_FROM_SQLITE:-True}" = "true" ]; then
        echo "Checking initial seed from db.sqlite3 -> MongoDB + MinIO..."
        python manage.py seed_from_sqlite --if-empty
    fi
fi

exec "$@"
