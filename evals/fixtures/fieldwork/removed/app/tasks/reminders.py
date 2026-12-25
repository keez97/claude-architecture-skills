"""Scheduled reminder tasks, run by celery beat."""

from datetime import timedelta

from celery.utils.log import get_task_logger

from app.core.clock import end_of_day, start_of_day, today
from app.core.db import SessionLocal
from app.core.redis import redis_client
from app.tasks.celery_app import celery_app
from app.tasks.notifications import send_invoice_email, send_text

logger = get_task_logger(__name__)

LOCK_SECONDS = 600


def _only_once(name: str) -> bool:
    """Stop two beat processes from starting the same reminder run."""
    return bool(redis_client.set(f"lock:{name}:{today().isoformat()}", "1", nx=True, ex=LOCK_SECONDS))


@celery_app.task
def send_appointment_reminders() -> int:
    """Text customers the evening before their appointment."""
    from app.accounts import service as accounts_service
    from app.customers import service as customers_service
    from app.jobs import service as jobs_service
    from app.scheduling import service as scheduling_service

    if not _only_once("appointment-reminders"):
        return 0

    tomorrow = today() + timedelta(days=1)
    queued = 0
    with SessionLocal() as db:
        for business_id in accounts_service.list_business_ids(db):
            business = accounts_service.get_business(db, business_id)
            appointments = scheduling_service.list_appointments(
                db, business_id, start_of_day(tomorrow), end_of_day(tomorrow)
            )
            for appointment in appointments:
                job = jobs_service.get_job(db, business_id, appointment.job_id)
                customer = customers_service.get_customer(db, business_id, job.customer_id)
                if not customer.phone:
                    continue
                arrival = appointment.starts_at.strftime("%H:%M")
                send_text.delay(
                    customer.phone,
                    f"{business.name}: a reminder that we are due with you tomorrow at {arrival}.",
                )
                queued += 1
    logger.info("queued %s appointment reminders for %s", queued, tomorrow)
    return queued


@celery_app.task
def send_overdue_reminders() -> int:
    """Weekly reminder for invoices more than a week past their due date."""
    from app.accounts import service as accounts_service
    from app.invoicing import service as invoicing_service

    if not _only_once("overdue-reminders"):
        return 0

    cutoff = today() - timedelta(days=7)
    queued = 0
    with SessionLocal() as db:
        for business_id in accounts_service.list_business_ids(db):
            for invoice in invoicing_service.overdue(db, business_id, on=cutoff):
                send_invoice_email.delay(business_id, invoice.id)
                queued += 1
    logger.info("queued %s overdue invoice reminders", queued)
    return queued
