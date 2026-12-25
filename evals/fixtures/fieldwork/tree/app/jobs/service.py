"""Jobs: the unit of work done for a customer."""

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.accounts import service as accounts_service
from app.audit import service as audit_service
from app.core import sequences
from app.core.clock import utcnow
from app.core.errors import Conflict, ValidationFailed, not_found
from app.core.pagination import PageParams, paginate
from app.customers import service as customers_service
from app.jobs import pricing
from app.jobs.models import Job, JobLineItem, JobNote
from app.jobs.schemas import JobCreate, JobUpdate, LineItemIn
from app.notifications import email, templates


def _clean_postcode(value: str | None) -> str | None:
    if not value:
        return None
    return " ".join(value.upper().split())


def _next_reference(db: Session, business_id: int) -> str:
    return sequences.format_reference("J", sequences.next_value(db, business_id, "job"))


def _build_line(business_id: int, position: int, item: LineItemIn) -> JobLineItem:
    return JobLineItem(
        business_id=business_id,
        position=position,
        kind=item.kind,
        description=item.description.strip(),
        quantity=item.quantity,
        unit_price_cents=item.unit_price_cents,
        taxable=item.taxable,
        part_id=item.part_id,
    )


def _reprice(job: Job) -> None:
    totals = pricing.price_lines(
        [
            pricing.line_input(line.quantity, line.unit_price_cents, line.taxable)
            for line in job.line_items
        ],
        job.discount_bp,
        job.tax_rate_bp,
    )
    job.subtotal_cents = totals.subtotal_cents
    job.discount_cents = totals.discount_cents
    job.tax_cents = totals.tax_cents
    job.total_cents = totals.total_cents


def estimate_totals(lines: list[dict], discount_bp: int, tax_rate_bp: int) -> pricing.Totals:
    """Price a set of lines without storing anything. Quotes are priced with this."""
    inputs = [
        pricing.line_input(line["quantity"], line["unit_price_cents"], line.get("taxable", True))
        for line in lines
    ]
    return pricing.price_lines(inputs, discount_bp, tax_rate_bp)


def labour_estimate(db: Session, business_id: int, minutes: int, include_callout: bool) -> pricing.Totals:
    business = accounts_service.get_business(db, business_id)
    lines = [pricing.labour_line(minutes, business.hourly_rate_cents)]
    if include_callout and business.callout_fee_cents:
        lines.append(pricing.callout_line(business.callout_fee_cents))
    return estimate_totals(lines, 0, business.tax_rate_bp)


def get_job(db: Session, business_id: int, job_id: int) -> Job:
    job = db.execute(
        select(Job).where(Job.business_id == business_id, Job.id == job_id)
    ).scalar_one_or_none()
    if job is None:
        raise not_found("job", job_id)
    return job


def get_job_detail(db: Session, business_id: int, job_id: int) -> dict:
    """A job with its line items, the customer's name and the quote it came from."""
    job = get_job(db, business_id, job_id)
    customer = customers_service.get_customer(db, business_id, job.customer_id)
    quote_reference = None
    if job.quote_id is not None:
        from app.quotes import service as quotes_service

        quote_reference = quotes_service.get_quote(db, business_id, job.quote_id).reference
    return {"job": job, "customer_name": customer.name, "quote_reference": quote_reference}


def list_jobs(
    db: Session,
    business_id: int,
    params: PageParams,
    status: str | None = None,
    customer_id: int | None = None,
    priority: str | None = None,
    text: str | None = None,
) -> tuple[list[Job], int]:
    stmt = select(Job).where(Job.business_id == business_id)
    if status:
        stmt = stmt.where(Job.status == status)
    if customer_id is not None:
        stmt = stmt.where(Job.customer_id == customer_id)
    if priority:
        stmt = stmt.where(Job.priority == priority)
    if text:
        pattern = f"%{text.strip()}%"
        stmt = stmt.where(
            or_(Job.title.ilike(pattern), Job.reference.ilike(pattern), Job.site_postcode.ilike(pattern))
        )
    return paginate(db, stmt.order_by(Job.created_at.desc(), Job.id.desc()), params)


def create_job(
    db: Session, business_id: int, data: JobCreate, actor_id: int | None = None
) -> Job:
    customer = customers_service.get_customer(db, business_id, data.customer_id)
    if customer.is_archived:
        raise ValidationFailed("this customer is archived")
    business = accounts_service.get_business(db, business_id)

    job = Job(
        business_id=business_id,
        reference=_next_reference(db, business_id),
        customer_id=customer.id,
        title=data.title.strip(),
        description=data.description,
        status="open",
        priority=data.priority,
        site_address=data.site_address or customer.display_address or None,
        site_postcode=_clean_postcode(data.site_postcode) or customer.postcode,
        access_notes=data.access_notes,
        required_skills=data.required_skills,
        estimated_minutes=data.estimated_minutes,
        discount_bp=data.discount_bp,
        tax_rate_bp=business.tax_rate_bp,
    )
    job.line_items = [
        _build_line(business_id, position, item) for position, item in enumerate(data.line_items)
    ]
    _reprice(job)
    db.add(job)
    db.flush()
    audit_service.record(db, business_id, actor_id, "job.created", "job", job.id)
    db.commit()
    return job


def create_job_from_quote(
    db: Session, business_id: int, quote, actor_id: int | None = None
) -> Job:
    """Create the job for an accepted quote, carrying over its lines and discount."""
    customer = customers_service.get_customer(db, business_id, quote.customer_id)
    job = Job(
        business_id=business_id,
        reference=_next_reference(db, business_id),
        customer_id=customer.id,
        quote_id=quote.id,
        title=quote.title,
        description=quote.description,
        status="open",
        priority="normal",
        site_address=quote.site_address or customer.display_address or None,
        site_postcode=quote.site_postcode or customer.postcode,
        required_skills=list(quote.required_skills or []),
        estimated_minutes=quote.estimated_minutes,
        discount_bp=quote.discount_bp,
        tax_rate_bp=quote.tax_rate_bp,
    )
    job.line_items = [
        JobLineItem(
            business_id=business_id,
            position=position,
            kind=line.kind,
            description=line.description,
            quantity=line.quantity,
            unit_price_cents=line.unit_price_cents,
            taxable=line.taxable,
        )
        for position, line in enumerate(quote.lines)
    ]
    _reprice(job)
    db.add(job)
    db.flush()
    audit_service.record(
        db, business_id, actor_id, "job.created", "job", job.id, {"quote_id": quote.id}
    )
    return job


def update_job(
    db: Session, business_id: int, job_id: int, data: JobUpdate, actor_id: int | None = None
) -> Job:
    job = get_job(db, business_id, job_id)
    if job.status in ("invoiced", "paid", "cancelled"):
        raise Conflict(f"a job that is {job.status} cannot be edited")
    changes = data.model_dump(exclude_unset=True)
    if "site_postcode" in changes:
        changes["site_postcode"] = _clean_postcode(changes["site_postcode"])
    for field, value in changes.items():
        setattr(job, field, value)
    if "discount_bp" in changes:
        _reprice(job)
    audit_service.record(
        db, business_id, actor_id, "job.updated", "job", job.id, {"fields": sorted(changes)}
    )
    db.commit()
    return job


def set_line_items(
    db: Session,
    business_id: int,
    job_id: int,
    items: list[LineItemIn],
    actor_id: int | None = None,
) -> Job:
    """Replace a job's line items and reprice it."""
    job = get_job(db, business_id, job_id)
    if job.status in ("invoiced", "paid", "cancelled"):
        raise Conflict(f"a job that is {job.status} cannot be repriced")
    job.line_items = [
        _build_line(business_id, position, item) for position, item in enumerate(items)
    ]
    _reprice(job)
    db.flush()
    if job.quote_id is not None:
        from app.quotes import service as quotes_service

        quotes_service.revise_from_job(db, business_id, job.quote_id, job)
    audit_service.record(
        db, business_id, actor_id, "job.repriced", "job", job.id, {"total_cents": job.total_cents}
    )
    db.commit()
    return job


def add_line_item(
    db: Session,
    business_id: int,
    job_id: int,
    kind: str,
    description: str,
    quantity: float,
    unit_price_cents: int,
    taxable: bool = True,
    part_id: int | None = None,
) -> JobLineItem:
    """Append one line to a job and reprice it. The caller commits."""
    job = get_job(db, business_id, job_id)
    if job.status in ("invoiced", "paid", "cancelled"):
        raise Conflict(f"a job that is {job.status} cannot be repriced")
    item = LineItemIn(
        kind=kind,
        description=description,
        quantity=quantity,
        unit_price_cents=unit_price_cents,
        taxable=taxable,
        part_id=part_id,
    )
    line = _build_line(business_id, len(job.line_items), item)
    job.line_items.append(line)
    _reprice(job)
    db.flush()
    return line


def start_job(db: Session, business_id: int, job_id: int, actor_id: int | None = None) -> Job:
    job = get_job(db, business_id, job_id)
    if job.status not in ("open", "scheduled"):
        raise Conflict(f"a job that is {job.status} cannot be started")
    job.status = "in_progress"
    job.started_at = utcnow()
    audit_service.record(db, business_id, actor_id, "job.started", "job", job.id)
    db.commit()
    return job


def complete_job(db: Session, business_id: int, job_id: int, actor_id: int | None = None) -> Job:
    job = get_job(db, business_id, job_id)
    if job.status in ("completed", "invoiced", "paid", "cancelled"):
        raise Conflict(f"a job that is {job.status} cannot be completed")
    now = utcnow()
    job.status = "completed"
    job.completed_at = now
    if job.started_at is None:
        job.started_at = now
    audit_service.record(db, business_id, actor_id, "job.completed", "job", job.id)

    customer = customers_service.get_customer(db, business_id, job.customer_id)
    if customer.can_receive_email:
        business = accounts_service.get_business(db, business_id)
        subject, body = templates.job_completed_email(
            customer.name, business.name, job.reference, job.title
        )
        email.send_email(customer.email, subject, body, reply_to=business.email)
    db.commit()
    return job


def cancel_job(
    db: Session, business_id: int, job_id: int, reason: str, actor_id: int | None = None
) -> Job:
    job = get_job(db, business_id, job_id)
    if job.status in ("invoiced", "paid"):
        raise Conflict("a job that has been invoiced cannot be cancelled; void the invoice first")
    if job.status == "cancelled":
        return job
    job.status = "cancelled"
    job.cancelled_at = utcnow()
    job.cancel_reason = reason.strip()
    job.scheduled_start = None
    if job.quote_id is not None:
        from app.quotes import service as quotes_service

        quotes_service.release_job(db, business_id, job.quote_id)
    audit_service.record(
        db, business_id, actor_id, "job.cancelled", "job", job.id, {"reason": job.cancel_reason}
    )
    db.commit()
    return job


def reopen_job(db: Session, business_id: int, job_id: int, actor_id: int | None = None) -> Job:
    job = get_job(db, business_id, job_id)
    if job.status not in ("cancelled", "completed"):
        raise Conflict(f"a job that is {job.status} cannot be reopened")
    job.status = "open"
    job.completed_at = None
    job.cancelled_at = None
    job.cancel_reason = None
    audit_service.record(db, business_id, actor_id, "job.reopened", "job", job.id)
    db.commit()
    return job


def add_note(
    db: Session, business_id: int, job_id: int, body: str, author_id: int | None = None
) -> JobNote:
    job = get_job(db, business_id, job_id)
    note = JobNote(business_id=business_id, job_id=job.id, author_id=author_id, body=body.strip())
    db.add(note)
    db.commit()
    return note


def list_notes(db: Session, business_id: int, job_id: int) -> list[JobNote]:
    job = get_job(db, business_id, job_id)
    stmt = (
        select(JobNote)
        .where(JobNote.business_id == business_id, JobNote.job_id == job.id)
        .order_by(JobNote.created_at, JobNote.id)
    )
    return list(db.execute(stmt).scalars().all())


def jobs_for_customer(db: Session, business_id: int, customer_id: int) -> list[Job]:
    stmt = (
        select(Job)
        .where(Job.business_id == business_id, Job.customer_id == customer_id)
        .order_by(Job.created_at.desc())
    )
    return list(db.execute(stmt).scalars().all())
