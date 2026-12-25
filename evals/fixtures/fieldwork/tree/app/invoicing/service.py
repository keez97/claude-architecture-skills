"""Invoices: raising, sending, voiding and recording what has been paid."""

from datetime import date

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.accounts import service as accounts_service
from app.audit import service as audit_service
from app.core import outbox
from app.core.clock import today, utcnow
from app.core.config import settings
from app.core.errors import Conflict, ValidationFailed, not_found
from app.core.pagination import PageParams, paginate
from app.customers import service as customers_service
from app.invoicing import numbering, render, totals
from app.invoicing.models import OPEN_STATUSES, Invoice, InvoiceLine
from app.invoicing.schemas import InvoiceCreate, InvoiceLineIn
from app.jobs.models import Job, JobLineItem


def _retotal(invoice: Invoice) -> None:
    for line in invoice.lines:
        line.amount_cents = totals.line_amount_cents(line.quantity, line.unit_price_cents)
    result = totals.compute_totals(invoice.lines, invoice.discount_bp, invoice.tax_rate_bp)
    invoice.subtotal_cents = result.subtotal_cents
    invoice.tax_cents = result.tax_cents
    invoice.discount_cents = result.discount_cents
    invoice.total_cents = result.total_cents


def _build_lines(business_id: int, lines: list[InvoiceLineIn]) -> list[InvoiceLine]:
    return [
        InvoiceLine(
            business_id=business_id,
            position=position,
            kind=line.kind,
            description=line.description.strip(),
            quantity=line.quantity,
            unit_price_cents=line.unit_price_cents,
            taxable=line.taxable,
        )
        for position, line in enumerate(lines)
    ]


def get_invoice(db: Session, business_id: int, invoice_id: int) -> Invoice:
    invoice = db.execute(
        select(Invoice).where(Invoice.business_id == business_id, Invoice.id == invoice_id)
    ).scalar_one_or_none()
    if invoice is None:
        raise not_found("invoice", invoice_id)
    return invoice


def get_by_external_id(db: Session, business_id: int, provider: str, external_id: str) -> Invoice | None:
    stmt = select(Invoice).where(
        Invoice.business_id == business_id,
        Invoice.external_provider == provider,
        Invoice.external_id == external_id,
    )
    return db.execute(stmt).scalar_one_or_none()


def list_invoices(
    db: Session,
    business_id: int,
    params: PageParams,
    status: str | None = None,
    customer_id: int | None = None,
    job_id: int | None = None,
    text: str | None = None,
    unexported_only: bool = False,
) -> tuple[list[Invoice], int]:
    stmt = select(Invoice).where(Invoice.business_id == business_id)
    if status:
        stmt = stmt.where(Invoice.status == status)
    if customer_id is not None:
        stmt = stmt.where(Invoice.customer_id == customer_id)
    if job_id is not None:
        stmt = stmt.where(Invoice.job_id == job_id)
    if text:
        pattern = f"%{text.strip()}%"
        stmt = stmt.where(or_(Invoice.number.ilike(pattern), Invoice.notes.ilike(pattern)))
    if unexported_only:
        stmt = stmt.where(Invoice.external_id.is_(None), Invoice.status != "draft")
    return paginate(db, stmt.order_by(Invoice.issued_on.desc(), Invoice.id.desc()), params)


def overdue(db: Session, business_id: int, on: date | None = None) -> list[Invoice]:
    """Sent invoices with a balance whose due date has passed."""
    stmt = (
        select(Invoice)
        .where(
            Invoice.business_id == business_id,
            Invoice.status.in_(OPEN_STATUSES),
            Invoice.due_on < (on or today()),
        )
        .order_by(Invoice.due_on)
    )
    return list(db.execute(stmt).scalars().all())


def create_invoice(
    db: Session, business_id: int, data: InvoiceCreate, actor_id: int | None = None
) -> Invoice:
    """Raise an invoice that is not tied to a job."""
    customer = customers_service.get_customer(db, business_id, data.customer_id)
    business = accounts_service.get_business(db, business_id)
    issued = today()
    invoice = Invoice(
        business_id=business_id,
        number=numbering.next_invoice_number(db, business_id, business.invoice_prefix),
        customer_id=customer.id,
        status="draft",
        currency=business.currency,
        issued_on=issued,
        due_on=data.due_on or numbering.due_date(issued, business.invoice_due_days),
        notes=data.notes,
        discount_bp=data.discount_bp,
        tax_rate_bp=business.tax_rate_bp,
    )
    invoice.lines = _build_lines(business_id, data.lines)
    _retotal(invoice)
    db.add(invoice)
    db.flush()
    audit_service.record(db, business_id, actor_id, "invoice.created", "invoice", invoice.id)
    db.commit()
    return invoice


def create_invoice_from_job(
    db: Session,
    business_id: int,
    job_id: int,
    notes: str | None = None,
    due_on: date | None = None,
    actor_id: int | None = None,
) -> Invoice:
    """Raise the invoice for a finished job from the job's line items."""
    job = db.execute(
        select(Job).where(Job.business_id == business_id, Job.id == job_id)
    ).scalar_one_or_none()
    if job is None:
        raise not_found("job", job_id)
    if job.status in ("invoiced", "paid"):
        raise Conflict(f"job {job.reference} has already been invoiced")
    if job.status == "cancelled":
        raise Conflict(f"job {job.reference} was cancelled")
    if job.completed_at is None:
        raise Conflict(f"job {job.reference} has not been finished yet")

    job_lines = db.execute(
        select(JobLineItem)
        .where(JobLineItem.business_id == business_id, JobLineItem.job_id == job.id)
        .order_by(JobLineItem.position)
    ).scalars().all()
    if not job_lines:
        raise ValidationFailed(f"job {job.reference} has nothing to invoice")

    customer = customers_service.get_customer(db, business_id, job.customer_id)
    business = accounts_service.get_business(db, business_id)
    issued = today()
    invoice = Invoice(
        business_id=business_id,
        number=numbering.next_invoice_number(db, business_id, business.invoice_prefix),
        customer_id=customer.id,
        job_id=job.id,
        status="draft",
        currency=business.currency,
        issued_on=issued,
        due_on=due_on or numbering.due_date(issued, business.invoice_due_days),
        notes=notes or f"{job.reference}: {job.title}",
        discount_bp=job.discount_bp,
        tax_rate_bp=job.tax_rate_bp,
    )
    invoice.lines = [
        InvoiceLine(
            business_id=business_id,
            position=position,
            kind=line.kind,
            description=line.description,
            quantity=line.quantity,
            unit_price_cents=line.unit_price_cents,
            taxable=line.taxable,
        )
        for position, line in enumerate(job_lines)
    ]
    _retotal(invoice)
    db.add(invoice)
    job.status = "invoiced"
    db.flush()
    audit_service.record(
        db, business_id, actor_id, "invoice.created", "invoice", invoice.id, {"job_id": job.id}
    )
    db.commit()
    return invoice


def replace_lines(
    db: Session,
    business_id: int,
    invoice_id: int,
    lines: list[InvoiceLineIn],
    discount_bp: int | None = None,
    actor_id: int | None = None,
) -> Invoice:
    invoice = get_invoice(db, business_id, invoice_id)
    if invoice.status != "draft":
        raise Conflict("only a draft invoice can be edited; void it and raise a new one")
    invoice.lines = _build_lines(business_id, lines)
    if discount_bp is not None:
        invoice.discount_bp = discount_bp
    _retotal(invoice)
    audit_service.record(
        db, business_id, actor_id, "invoice.edited", "invoice", invoice.id,
        {"total_cents": invoice.total_cents},
    )
    db.commit()
    return invoice


def render_text(db: Session, business_id: int, invoice_id: int) -> str:
    invoice = get_invoice(db, business_id, invoice_id)
    customer = customers_service.get_customer(db, business_id, invoice.customer_id)
    business = accounts_service.get_business(db, business_id)
    return render.render_invoice_text(
        invoice, customer.name, customer.display_address, business.name, business.tax_registration
    )


def send_invoice(
    db: Session, business_id: int, invoice_id: int, actor_id: int | None = None
) -> Invoice:
    """Finalise an invoice and email it to the customer."""
    invoice = get_invoice(db, business_id, invoice_id)
    if invoice.status == "void":
        raise Conflict("a void invoice cannot be sent")
    if invoice.total_cents <= 0:
        raise ValidationFailed("an invoice needs a total above zero before it is sent")
    customer = customers_service.get_customer(db, business_id, invoice.customer_id)
    if not customer.email:
        raise ValidationFailed(f"{customer.name} has no email address")
    business = accounts_service.get_business(db, business_id)

    if invoice.status == "draft":
        invoice.status = "sent"
    invoice.sent_at = utcnow()
    outbox.enqueue(
        db,
        business_id,
        "invoice_email",
        {
            "to": customer.email,
            "reply_to": business.email,
            "customer_name": customer.name,
            "business_name": business.name,
            "invoice_id": invoice.id,
            "invoice_number": invoice.number,
            "total_cents": invoice.balance_cents,
            "currency": invoice.currency,
            "due_on": invoice.due_on.strftime("%d %B %Y"),
            "invoice_text": render.render_invoice_text(
                invoice,
                customer.name,
                customer.display_address,
                business.name,
                business.tax_registration,
            ),
            "pay_url": f"{settings.public_base_url}/pay/{invoice.number}",
        },
    )
    audit_service.record(db, business_id, actor_id, "invoice.sent", "invoice", invoice.id)
    db.commit()
    return invoice


def void_invoice(
    db: Session, business_id: int, invoice_id: int, reason: str, actor_id: int | None = None
) -> Invoice:
    invoice = get_invoice(db, business_id, invoice_id)
    if invoice.status == "void":
        return invoice
    if invoice.paid_cents > 0:
        raise Conflict("an invoice with payments against it cannot be voided; refund it first")
    invoice.status = "void"
    invoice.voided_at = utcnow()
    invoice.void_reason = reason.strip()
    if invoice.job_id is not None:
        job = db.execute(
            select(Job).where(Job.business_id == business_id, Job.id == invoice.job_id)
        ).scalar_one()
        job.status = "completed"
    audit_service.record(
        db, business_id, actor_id, "invoice.voided", "invoice", invoice.id,
        {"reason": invoice.void_reason},
    )
    db.commit()
    return invoice


def apply_payment(db: Session, business_id: int, invoice_id: int, amount_cents: int) -> Invoice:
    """Record money received against an invoice."""
    invoice = get_invoice(db, business_id, invoice_id)
    if invoice.status in ("draft", "void"):
        raise Conflict(f"an invoice that is {invoice.status} cannot take a payment")
    invoice.paid_cents += amount_cents
    invoice.status = totals.status_for(invoice.total_cents, invoice.paid_cents, was_sent=True)
    if invoice.status == "paid":
        invoice.paid_at = utcnow()
        if invoice.job_id is not None:
            job = db.execute(
                select(Job).where(Job.business_id == business_id, Job.id == invoice.job_id)
            ).scalar_one()
            job.status = "paid"
    db.commit()
    return invoice


def apply_refund(db: Session, business_id: int, invoice_id: int, amount_cents: int) -> Invoice:
    """Record money returned to the customer against an invoice."""
    invoice = get_invoice(db, business_id, invoice_id)
    invoice.paid_cents -= amount_cents
    invoice.status = totals.status_for(invoice.total_cents, invoice.paid_cents, was_sent=True)
    if invoice.status != "paid":
        invoice.paid_at = None
    db.commit()
    return invoice


def mark_exported(
    db: Session,
    business_id: int,
    invoice_id: int,
    provider: str,
    external_id: str,
    external_status: str | None = None,
) -> Invoice:
    """Record that an invoice now exists in the accounting package."""
    invoice = get_invoice(db, business_id, invoice_id)
    invoice.external_provider = provider
    invoice.external_id = external_id
    invoice.external_status = external_status
    invoice.exported_at = utcnow()
    if provider == "xero":
        invoice.external_url = (
            f"https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID={external_id}"
        )
    elif provider == "quickbooks":
        invoice.external_url = f"https://app.qbo.intuit.com/app/invoice?txnId={external_id}"
    db.commit()
    return invoice


def set_external_status(
    db: Session, business_id: int, invoice_id: int, external_status: str
) -> Invoice:
    invoice = get_invoice(db, business_id, invoice_id)
    invoice.external_status = external_status
    db.commit()
    return invoice


def invoices_for_customer(db: Session, business_id: int, customer_id: int) -> list[Invoice]:
    stmt = (
        select(Invoice)
        .where(Invoice.business_id == business_id, Invoice.customer_id == customer_id)
        .order_by(Invoice.issued_on.desc(), Invoice.id.desc())
    )
    return list(db.execute(stmt).scalars().all())
