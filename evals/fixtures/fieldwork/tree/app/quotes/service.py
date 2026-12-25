"""Quotes: priced offers of work that become jobs when the customer accepts."""

from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.accounts import service as accounts_service
from app.audit import service as audit_service
from app.core import sequences
from app.core.clock import today, utcnow
from app.core.errors import Conflict, ValidationFailed, not_found
from app.core.money import portion, round_cents
from app.core.pagination import PageParams, paginate
from app.customers import service as customers_service
from app.quotes.models import Quote, QuoteLine
from app.quotes.schemas import QuoteCreate, QuoteLineIn, QuoteUpdate


def _build_lines(business_id: int, lines: list[QuoteLineIn]) -> list[QuoteLine]:
    return [
        QuoteLine(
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


def _reprice(quote: Quote) -> None:
    from app.jobs import service as jobs_service

    totals = jobs_service.estimate_totals(
        [
            {
                "quantity": line.quantity,
                "unit_price_cents": line.unit_price_cents,
                "taxable": line.taxable,
            }
            for line in quote.lines
        ],
        quote.discount_bp,
        quote.tax_rate_bp,
    )
    quote.subtotal_cents = totals.subtotal_cents
    quote.discount_cents = totals.discount_cents
    quote.tax_cents = totals.tax_cents
    quote.total_cents = totals.total_cents
    quote.deposit_cents = round_cents(portion(totals.total_cents, quote.deposit_bp))


def get_quote(db: Session, business_id: int, quote_id: int) -> Quote:
    quote = db.execute(
        select(Quote).where(Quote.business_id == business_id, Quote.id == quote_id)
    ).scalar_one_or_none()
    if quote is None:
        raise not_found("quote", quote_id)
    return quote


def get_quote_detail(db: Session, business_id: int, quote_id: int) -> dict:
    """A quote with its lines and, once accepted, the job it turned into."""
    quote = get_quote(db, business_id, quote_id)
    job_reference = job_status = None
    if quote.job_id is not None:
        from app.jobs import service as jobs_service

        job = jobs_service.get_job(db, business_id, quote.job_id)
        job_reference, job_status = job.reference, job.status
    return {"quote": quote, "job_reference": job_reference, "job_status": job_status}


def list_quotes(
    db: Session,
    business_id: int,
    params: PageParams,
    status: str | None = None,
    customer_id: int | None = None,
) -> tuple[list[Quote], int]:
    stmt = select(Quote).where(Quote.business_id == business_id)
    if status:
        stmt = stmt.where(Quote.status == status)
    if customer_id is not None:
        stmt = stmt.where(Quote.customer_id == customer_id)
    return paginate(db, stmt.order_by(Quote.created_at.desc(), Quote.id.desc()), params)


def create_quote(
    db: Session, business_id: int, data: QuoteCreate, actor_id: int | None = None
) -> Quote:
    customer = customers_service.get_customer(db, business_id, data.customer_id)
    if customer.is_archived:
        raise ValidationFailed("this customer is archived")
    business = accounts_service.get_business(db, business_id)

    quote = Quote(
        business_id=business_id,
        reference=sequences.format_reference("Q", sequences.next_value(db, business_id, "quote")),
        customer_id=customer.id,
        title=data.title.strip(),
        description=data.description,
        status="draft",
        site_address=data.site_address or customer.display_address or None,
        site_postcode=(data.site_postcode or customer.postcode or "").upper().strip() or None,
        required_skills=data.required_skills,
        estimated_minutes=data.estimated_minutes,
        discount_bp=data.discount_bp,
        deposit_bp=data.deposit_bp,
        tax_rate_bp=business.tax_rate_bp,
    )
    quote.lines = _build_lines(business_id, data.lines)
    _reprice(quote)
    db.add(quote)
    db.flush()
    audit_service.record(db, business_id, actor_id, "quote.created", "quote", quote.id)
    db.commit()
    return quote


def update_quote(
    db: Session, business_id: int, quote_id: int, data: QuoteUpdate, actor_id: int | None = None
) -> Quote:
    quote = get_quote(db, business_id, quote_id)
    if quote.status not in ("draft", "sent"):
        raise Conflict(f"a quote that is {quote.status} cannot be edited")
    changes = data.model_dump(exclude_unset=True, exclude={"lines"})
    for field, value in changes.items():
        setattr(quote, field, value)
    if data.lines is not None:
        quote.lines = _build_lines(business_id, data.lines)
    if quote.status == "sent":
        quote.version += 1
    _reprice(quote)
    audit_service.record(
        db, business_id, actor_id, "quote.updated", "quote", quote.id, {"version": quote.version}
    )
    db.commit()
    return quote


def mark_sent(
    db: Session, business_id: int, quote_id: int, actor_id: int | None = None
) -> Quote:
    quote = get_quote(db, business_id, quote_id)
    if quote.status not in ("draft", "sent"):
        raise Conflict(f"a quote that is {quote.status} cannot be sent")
    if not quote.lines:
        raise ValidationFailed("a quote needs at least one line before it is sent")
    business = accounts_service.get_business(db, business_id)
    quote.status = "sent"
    quote.sent_at = utcnow()
    quote.valid_until = today() + timedelta(days=business.quote_valid_days)
    audit_service.record(db, business_id, actor_id, "quote.sent", "quote", quote.id)
    db.commit()
    return quote


def accept_quote(
    db: Session, business_id: int, quote_id: int, actor_id: int | None = None
) -> Quote:
    """Mark a quote accepted and create its job."""
    quote = get_quote(db, business_id, quote_id)
    if quote.status != "sent":
        raise Conflict(f"a quote that is {quote.status} cannot be accepted")
    if quote.valid_until is not None and quote.valid_until < today():
        raise Conflict("this quote has expired; send it again to renew it")

    from app.jobs import service as jobs_service

    job = jobs_service.create_job_from_quote(db, business_id, quote, actor_id=actor_id)
    quote.status = "accepted"
    quote.accepted_at = utcnow()
    quote.job_id = job.id
    audit_service.record(
        db, business_id, actor_id, "quote.accepted", "quote", quote.id, {"job_id": job.id}
    )
    db.commit()
    return quote


def decline_quote(
    db: Session,
    business_id: int,
    quote_id: int,
    reason: str | None = None,
    actor_id: int | None = None,
) -> Quote:
    quote = get_quote(db, business_id, quote_id)
    if quote.status != "sent":
        raise Conflict(f"a quote that is {quote.status} cannot be declined")
    quote.status = "declined"
    quote.declined_at = utcnow()
    quote.decline_reason = reason
    audit_service.record(db, business_id, actor_id, "quote.declined", "quote", quote.id)
    db.commit()
    return quote


def expire_quotes(db: Session, business_id: int, on: date | None = None) -> int:
    """Mark sent quotes whose validity has passed as expired. Returns how many."""
    cutoff = on or today()
    stmt = select(Quote).where(
        Quote.business_id == business_id,
        Quote.status == "sent",
        Quote.valid_until.is_not(None),
        Quote.valid_until < cutoff,
    )
    quotes = list(db.execute(stmt).scalars().all())
    for quote in quotes:
        quote.status = "expired"
    db.commit()
    return len(quotes)


def revise_from_job(db: Session, business_id: int, quote_id: int, job) -> Quote:
    """Bring an accepted quote in line with its job after the job was repriced.

    The quote keeps its reference and gains a new version so the customer's
    copy of the paperwork matches the work being done. The caller commits.
    """
    quote = get_quote(db, business_id, quote_id)
    quote.lines = [
        QuoteLine(
            business_id=business_id,
            position=position,
            kind=line.kind,
            description=line.description,
            quantity=line.quantity,
            unit_price_cents=line.unit_price_cents,
            taxable=line.taxable,
        )
        for position, line in enumerate(job.line_items)
    ]
    quote.discount_bp = job.discount_bp
    quote.version += 1
    _reprice(quote)
    db.flush()
    return quote


def release_job(db: Session, business_id: int, quote_id: int) -> Quote:
    """Detach a quote from its job after the job was cancelled. The caller commits."""
    quote = get_quote(db, business_id, quote_id)
    quote.job_id = None
    if quote.status == "accepted":
        quote.status = "sent"
        quote.accepted_at = None
    db.flush()
    return quote


def quotes_for_customer(db: Session, business_id: int, customer_id: int) -> list[Quote]:
    stmt = (
        select(Quote)
        .where(Quote.business_id == business_id, Quote.customer_id == customer_id)
        .order_by(Quote.created_at.desc())
    )
    return list(db.execute(stmt).scalars().all())
