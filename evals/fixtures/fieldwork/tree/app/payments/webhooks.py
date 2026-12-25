"""Events sent by the payment provider.

The provider calls us when a payment page is completed, when a charge fails
and when a refund goes through. Each event is signed with the shared webhook
secret.
"""

import time

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import service as audit_service
from app.core import security
from app.core.clock import utcnow
from app.core.config import settings
from app.core.errors import Unauthorised
from app.core.logging import get_logger
from app.invoicing import service as invoicing_service
from app.jobs.models import Job
from app.payments import service as payments_service
from app.payments.models import Payment

logger = get_logger(__name__)


def verify_signature(body: bytes, header: str | None) -> None:
    """Check the `Paystream-Signature: t=<unix time>,v1=<hex hmac>` header."""
    parts = dict(item.split("=", 1) for item in (header or "").split(",") if "=" in item)
    timestamp, signature = parts.get("t"), parts.get("v1")
    if not timestamp or not signature or not timestamp.isdigit():
        raise Unauthorised("missing webhook signature")
    if abs(time.time() - int(timestamp)) > settings.payments_webhook_tolerance_seconds:
        raise Unauthorised("webhook timestamp is outside the accepted window")
    signed = f"{timestamp}.".encode() + body
    if not security.signature_matches(settings.payments_webhook_secret, signed, signature):
        raise Unauthorised("webhook signature does not match")


def _find_payment(db: Session, data: dict) -> Payment | None:
    """Find our payment for a provider object by charge id, then by session id."""
    charge_id = data.get("charge") or data.get("id")
    if charge_id:
        payment = db.execute(
            select(Payment).where(Payment.provider_charge_id == charge_id)
        ).scalar_one_or_none()
        if payment is not None:
            return payment
    session_id = data.get("session")
    if session_id:
        return db.execute(
            select(Payment).where(Payment.provider_session_id == session_id)
        ).scalar_one_or_none()
    return None


def _on_charge_succeeded(db: Session, data: dict) -> str:
    payment = _find_payment(db, data)
    if payment is None:
        return "unknown_payment"
    if payment.status != "pending":
        return "already_recorded"

    invoice = invoicing_service.get_invoice(db, payment.business_id, payment.invoice_id)
    payment.status = "succeeded"
    payment.provider_charge_id = data.get("id") or payment.provider_charge_id
    payment.received_at = utcnow()
    if data.get("amount"):
        payment.amount_cents = int(data["amount"])
    payments_service.enqueue_receipt(db, payment, invoice)
    audit_service.record(
        db, payment.business_id, None, "payment.confirmed", "payment", payment.id,
        {"invoice_id": payment.invoice_id, "amount_cents": payment.amount_cents},
    )
    db.commit()

    invoicing_service.apply_payment(
        db, payment.business_id, payment.invoice_id, payment.amount_cents
    )
    return "recorded"


def _on_charge_failed(db: Session, data: dict) -> str:
    payment = _find_payment(db, data)
    if payment is None:
        return "unknown_payment"
    if payment.status != "pending":
        return "already_recorded"
    payment.status = "failed"
    payment.failure_reason = (data.get("failure_message") or "payment failed")[:255]
    db.commit()
    return "recorded"


def _on_charge_refunded(db: Session, data: dict) -> str:
    payment = _find_payment(db, data)
    if payment is None:
        return "unknown_payment"
    amount = int(data.get("refund", {}).get("amount") or 0)
    if amount <= 0:
        return "ignored"

    payment.refunded_cents += amount
    payment.status = (
        "refunded" if payment.refunded_cents >= payment.amount_cents else "partially_refunded"
    )
    audit_service.record(
        db, payment.business_id, None, "payment.refunded", "payment", payment.id,
        {"amount_cents": amount},
    )
    db.commit()

    invoice = invoicing_service.apply_refund(
        db, payment.business_id, payment.invoice_id, amount
    )
    if invoice.job_id is not None and invoice.status != "paid":
        job = db.execute(
            select(Job).where(Job.business_id == payment.business_id, Job.id == invoice.job_id)
        ).scalar_one_or_none()
        if job is not None and job.status == "paid":
            job.status = "invoiced"
            db.commit()
    return "recorded"


HANDLERS = {
    "charge.succeeded": _on_charge_succeeded,
    "charge.failed": _on_charge_failed,
    "charge.refunded": _on_charge_refunded,
}


def handle_event(db: Session, event: dict) -> str:
    """Apply one provider event. Returns a short result for the response body."""
    kind = event.get("type", "")
    handler = HANDLERS.get(kind)
    if handler is None:
        logger.info("payment webhook ignored type=%s", kind)
        return "ignored"
    result = handler(db, event.get("data") or {})
    logger.info("payment webhook type=%s result=%s", kind, result)
    return result
