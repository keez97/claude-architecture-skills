"""Payments against invoices: card charges, payment links and manual receipts."""

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.accounts import service as accounts_service
from app.audit import service as audit_service
from app.core import outbox
from app.core.clock import utcnow
from app.core.config import settings
from app.core.errors import Conflict, UpstreamError, ValidationFailed, not_found
from app.core.pagination import PageParams, paginate
from app.customers import service as customers_service
from app.invoicing import service as invoicing_service
from app.payments import provider
from app.payments.models import Payment


def _payable_amount(invoice, requested_cents: int | None) -> int:
    if invoice.status not in ("sent", "partially_paid"):
        raise Conflict(f"an invoice that is {invoice.status} cannot be paid")
    amount = requested_cents if requested_cents is not None else invoice.balance_cents
    if amount <= 0:
        raise ValidationFailed("the amount must be above zero")
    if amount > invoice.balance_cents:
        raise ValidationFailed("the amount is more than the balance on the invoice")
    return amount


def enqueue_receipt(db: Session, payment: Payment, invoice) -> None:
    """Queue the receipt email for a payment in the caller's transaction."""
    customer = customers_service.get_customer(db, payment.business_id, invoice.customer_id)
    if not customer.email:
        return
    business = accounts_service.get_business(db, payment.business_id)
    outbox.enqueue(
        db,
        payment.business_id,
        "payment_receipt",
        {
            "to": customer.email,
            "reply_to": business.email,
            "customer_name": customer.name,
            "business_name": business.name,
            "payment_id": payment.id,
            "invoice_number": invoice.number,
            "amount_cents": payment.amount_cents,
            "currency": payment.currency,
            "balance_cents": max(0, invoice.balance_cents - payment.amount_cents),
        },
    )


def get_payment(db: Session, business_id: int, payment_id: int) -> Payment:
    payment = db.execute(
        select(Payment).where(Payment.business_id == business_id, Payment.id == payment_id)
    ).scalar_one_or_none()
    if payment is None:
        raise not_found("payment", payment_id)
    return payment


def list_payments(
    db: Session,
    business_id: int,
    params: PageParams,
    invoice_id: int | None = None,
    status: str | None = None,
    method: str | None = None,
) -> tuple[list[Payment], int]:
    stmt = select(Payment).where(Payment.business_id == business_id)
    if invoice_id is not None:
        stmt = stmt.where(Payment.invoice_id == invoice_id)
    if status:
        stmt = stmt.where(Payment.status == status)
    if method:
        stmt = stmt.where(Payment.method == method)
    return paginate(db, stmt.order_by(Payment.created_at.desc(), Payment.id.desc()), params)


def charge_invoice(
    db: Session,
    business_id: int,
    invoice_id: int,
    source: str,
    amount_cents: int | None = None,
    actor_id: int | None = None,
) -> Payment:
    """Charge a card for an invoice and record the payment."""
    invoice = invoicing_service.get_invoice(db, business_id, invoice_id)
    amount = _payable_amount(invoice, amount_cents)

    try:
        charge = provider.create_charge(
            amount_cents=amount,
            currency=invoice.currency,
            source=source,
            description=f"Invoice {invoice.number}",
            metadata={"invoice_id": invoice.id, "business_id": business_id},
        )
    except provider.CardDeclined as exc:
        db.add(
            Payment(
                business_id=business_id,
                invoice_id=invoice.id,
                amount_cents=amount,
                currency=invoice.currency,
                method="card",
                status="failed",
                failure_reason=str(exc)[:255],
                recorded_by=actor_id,
            )
        )
        db.commit()
        raise ValidationFailed(f"the card was declined: {exc}") from exc
    except provider.ProviderError as exc:
        raise UpstreamError("the payment provider is not responding; try again shortly") from exc

    payment = Payment(
        business_id=business_id,
        invoice_id=invoice.id,
        amount_cents=amount,
        currency=invoice.currency,
        method="card",
        status="succeeded",
        provider_charge_id=charge["id"],
        received_at=utcnow(),
        recorded_by=actor_id,
    )
    db.add(payment)
    db.flush()
    enqueue_receipt(db, payment, invoice)
    audit_service.record(
        db, business_id, actor_id, "payment.charged", "payment", payment.id,
        {"invoice_id": invoice.id, "amount_cents": amount},
    )
    db.commit()

    invoicing_service.apply_payment(db, business_id, invoice.id, amount)
    return payment


def record_manual_payment(
    db: Session,
    business_id: int,
    invoice_id: int,
    amount_cents: int,
    method: str,
    reference: str | None = None,
    received_at: datetime | None = None,
    actor_id: int | None = None,
) -> Payment:
    """Record cash, a cheque or a bank transfer received outside Fieldwork."""
    invoice = invoicing_service.get_invoice(db, business_id, invoice_id)
    amount = _payable_amount(invoice, amount_cents)
    payment = Payment(
        business_id=business_id,
        invoice_id=invoice.id,
        amount_cents=amount,
        currency=invoice.currency,
        method=method,
        status="succeeded",
        reference=reference,
        received_at=received_at or utcnow(),
        recorded_by=actor_id,
    )
    db.add(payment)
    db.flush()
    enqueue_receipt(db, payment, invoice)
    audit_service.record(
        db, business_id, actor_id, "payment.recorded", "payment", payment.id,
        {"invoice_id": invoice.id, "amount_cents": amount, "method": method},
    )
    db.commit()

    invoicing_service.apply_payment(db, business_id, invoice.id, amount)
    return payment


def create_payment_link(
    db: Session, business_id: int, invoice_id: int, actor_id: int | None = None
) -> tuple[Payment, str]:
    """Create a hosted payment page for the balance of an invoice."""
    invoice = invoicing_service.get_invoice(db, business_id, invoice_id)
    amount = _payable_amount(invoice, None)
    try:
        session = provider.create_checkout_session(
            amount_cents=amount,
            currency=invoice.currency,
            description=f"Invoice {invoice.number}",
            success_url=f"{settings.public_base_url}/pay/{invoice.number}/thanks",
            cancel_url=f"{settings.public_base_url}/pay/{invoice.number}",
            metadata={"invoice_id": invoice.id, "business_id": business_id},
        )
    except provider.ProviderError as exc:
        raise UpstreamError("the payment provider is not responding; try again shortly") from exc

    payment = Payment(
        business_id=business_id,
        invoice_id=invoice.id,
        amount_cents=amount,
        currency=invoice.currency,
        method="link",
        status="pending",
        provider_session_id=session["id"],
        recorded_by=actor_id,
    )
    db.add(payment)
    db.commit()
    return payment, session["url"]


def request_refund(
    db: Session,
    business_id: int,
    payment_id: int,
    reason: str,
    amount_cents: int | None = None,
    actor_id: int | None = None,
) -> Payment:
    """Refund all or part of a payment.

    Card refunds are requested from the provider and take effect when the
    provider confirms them. Manual payments are refunded straight away.
    """
    payment = get_payment(db, business_id, payment_id)
    if payment.status not in ("succeeded", "partially_refunded"):
        raise Conflict(f"a payment that is {payment.status} cannot be refunded")
    refundable = payment.amount_cents - max(payment.refunded_cents, payment.refund_requested_cents)
    amount = amount_cents if amount_cents is not None else refundable
    if amount <= 0 or amount > refundable:
        raise ValidationFailed("the amount is more than is left to refund on this payment")

    if payment.provider_charge_id:
        try:
            provider.refund_charge(payment.provider_charge_id, amount, reason)
        except provider.ProviderError as exc:
            raise UpstreamError("the payment provider is not responding; try again shortly") from exc
        payment.refund_requested_cents += amount
        audit_service.record(
            db, business_id, actor_id, "payment.refund_requested", "payment", payment.id,
            {"amount_cents": amount, "reason": reason},
        )
        db.commit()
        return payment

    payment.refund_requested_cents += amount
    payment.refunded_cents += amount
    payment.status = (
        "refunded" if payment.refunded_cents >= payment.amount_cents else "partially_refunded"
    )
    audit_service.record(
        db, business_id, actor_id, "payment.refunded", "payment", payment.id,
        {"amount_cents": amount, "reason": reason},
    )
    db.commit()
    invoicing_service.apply_refund(db, business_id, payment.invoice_id, amount)
    return payment


def payments_for_invoice(db: Session, business_id: int, invoice_id: int) -> list[Payment]:
    stmt = (
        select(Payment)
        .where(Payment.business_id == business_id, Payment.invoice_id == invoice_id)
        .order_by(Payment.created_at)
    )
    return list(db.execute(stmt).scalars().all())
