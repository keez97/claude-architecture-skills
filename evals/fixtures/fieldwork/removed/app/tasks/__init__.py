"""Background tasks run by the Celery workers."""

from app.tasks.celery_app import celery_app

__all__ = ["celery_app"]
