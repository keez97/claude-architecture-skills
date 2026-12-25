"""Celery application.

Workers are started with:

    celery -A app.tasks.celery_app worker --loglevel=info --concurrency=4
    celery -A app.tasks.celery_app beat --loglevel=info
"""

from celery import Celery
from celery.schedules import crontab

from app.core.config import settings

celery_app = Celery(
    "fieldwork",
    broker=settings.celery_broker_url,
    backend=settings.celery_result_url,
    include=["app.tasks.notifications", "app.tasks.reminders"],
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    timezone="UTC",
    enable_utc=True,
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    task_time_limit=120,
    task_soft_time_limit=90,
    worker_prefetch_multiplier=1,
    worker_max_tasks_per_child=500,
    result_expires=3600,
    broker_transport_options={"visibility_timeout": 900},
    task_default_queue="default",
    task_routes={
        "app.tasks.notifications.*": {"queue": "notifications"},
        "app.tasks.reminders.*": {"queue": "scheduled"},
    },
)

celery_app.conf.beat_schedule = {
    "appointment-reminders": {
        "task": "app.tasks.reminders.send_appointment_reminders",
        "schedule": crontab(minute=0, hour=17),
    },
    "overdue-invoice-reminders": {
        "task": "app.tasks.reminders.send_overdue_reminders",
        "schedule": crontab(minute=30, hour=8, day_of_week="mon"),
    },
}
