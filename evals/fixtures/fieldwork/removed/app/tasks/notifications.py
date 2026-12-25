"""Email and SMS tasks."""

from celery.utils.log import get_task_logger

from app.core.db import SessionLocal
from app.core.errors import UpstreamError
from app.core.redis import redis_client
from app.notifications import email, sms, templates
from app.tasks.celery_app import celery_app

logger = get_task_logger(__name__)

RETRY_DELAYS = (30, 120, 600, 1800)
SENT_KEY_TTL_SECONDS = 86400


def _retry_delay(attempt: int) -> int:
    return RETRY_DELAYS[min(attempt, len(RETRY_DELAYS) - 1)]


def _first_send(key: str) -> bool:
    """True the first time a key is seen within a day."""
    return bool(redis_client.set(f"sent:{key}", "1", nx=True, ex=SENT_KEY_TTL_SECONDS))


@celery_app.task(bind=True, max_retries=len(RETRY_DELAYS))
def send_invoice_email(self, business_id: int, invoice_id: int) -> None:
    from app.accounts import service as accounts_service
    from app.customers import service as customers_service
    from app.invoicing import service as invoicing_service

    with SessionLocal() as db:
        business = accounts_service.get_business(db, business_id)
        invoice = invoicing_service.get_invoice(db, business_id, invoice_id)
        customer = customers_service.get_customer(db, business_id, invoice.customer_id)
        if not customer.email:
            logger.info("invoice %s has no customer email, skipping", invoice.number)
            return
        key = f"invoice:{invoice.id}:{invoice.sent_at}"
        if not _first_send(key):
            return
        subject, body = templates.invoice_email(
            customer_name=customer.name,
            business_name=business.name,
            invoice_number=invoice.number,
            total_cents=invoice.total_cents,
            currency=invoice.currency,
            due_on=invoice.due_on.strftime("%d %B %Y"),
            invoice_text=invoicing_service.render_text(db, business_id, invoice.id),
        )
        to, reply_to = customer.email, business.email
    try:
        email.send_email(to, subject, body, reply_to=reply_to)
    except UpstreamError as exc:
        redis_client.delete(f"sent:{key}")
        raise self.retry(exc=exc, countdown=_retry_delay(self.request.retries))


@celery_app.task(bind=True, max_retries=len(RETRY_DELAYS))
def send_payment_receipt(self, business_id: int, payment_id: int) -> None:
    from app.accounts import service as accounts_service
    from app.customers import service as customers_service
    from app.invoicing import service as invoicing_service
    from app.payments import service as payments_service

    with SessionLocal() as db:
        business = accounts_service.get_business(db, business_id)
        payment = payments_service.get_payment(db, business_id, payment_id)
        invoice = invoicing_service.get_invoice(db, business_id, payment.invoice_id)
        customer = customers_service.get_customer(db, business_id, invoice.customer_id)
        if not customer.email:
            return
        key = f"receipt:{payment.id}"
        if not _first_send(key):
            return
        subject, body = templates.payment_receipt_email(
            customer_name=customer.name,
            business_name=business.name,
            invoice_number=invoice.number,
            amount_cents=payment.amount_cents,
            currency=invoice.currency,
            balance_cents=invoice.balance_cents,
        )
        to, reply_to = customer.email, business.email
    try:
        email.send_email(to, subject, body, reply_to=reply_to)
    except UpstreamError as exc:
        redis_client.delete(f"sent:{key}")
        raise self.retry(exc=exc, countdown=_retry_delay(self.request.retries))


@celery_app.task(bind=True, max_retries=2)
def send_text(self, to: str, body: str) -> None:
    try:
        sms.send_sms(to, body)
    except UpstreamError as exc:
        raise self.retry(exc=exc, countdown=_retry_delay(self.request.retries))
