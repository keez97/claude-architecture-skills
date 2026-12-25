"""Parts and stock."""

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.audit import service as audit_service
from app.core.errors import Conflict, not_found
from app.core.money import portion, round_cents
from app.core.pagination import PageParams, paginate
from app.jobs import service as jobs_service
from app.parts.models import Part, StockMovement
from app.parts.schemas import PartCreate, PartUpdate

DEFAULT_MARKUP_BP = 3000


def price_from_cost(unit_cost_cents: int, markup_bp: int) -> int:
    return unit_cost_cents + round_cents(portion(unit_cost_cents, markup_bp))


def _move(
    db: Session,
    part: Part,
    delta: int,
    reason: str,
    job_id: int | None = None,
    note: str | None = None,
    recorded_by: int | None = None,
) -> StockMovement:
    part.stock_on_hand += delta
    movement = StockMovement(
        business_id=part.business_id,
        part_id=part.id,
        delta=delta,
        reason=reason,
        job_id=job_id,
        note=note,
        recorded_by=recorded_by,
    )
    db.add(movement)
    return movement


def get_part(db: Session, business_id: int, part_id: int) -> Part:
    part = db.execute(
        select(Part).where(Part.business_id == business_id, Part.id == part_id)
    ).scalar_one_or_none()
    if part is None:
        raise not_found("part", part_id)
    return part


def list_parts(
    db: Session,
    business_id: int,
    params: PageParams,
    text: str | None = None,
    include_inactive: bool = False,
) -> tuple[list[Part], int]:
    stmt = select(Part).where(Part.business_id == business_id)
    if not include_inactive:
        stmt = stmt.where(Part.is_active.is_(True))
    if text:
        pattern = f"%{text.strip()}%"
        stmt = stmt.where(or_(Part.name.ilike(pattern), Part.sku.ilike(pattern)))
    return paginate(db, stmt.order_by(Part.name, Part.id), params)


def low_stock(db: Session, business_id: int) -> list[Part]:
    """Active parts at or below their reorder level."""
    stmt = (
        select(Part)
        .where(
            Part.business_id == business_id,
            Part.is_active.is_(True),
            Part.stock_on_hand <= Part.reorder_level,
        )
        .order_by(Part.name)
    )
    return list(db.execute(stmt).scalars().all())


def create_part(
    db: Session, business_id: int, data: PartCreate, actor_id: int | None = None
) -> Part:
    existing = db.execute(
        select(Part.id).where(Part.business_id == business_id, Part.sku == data.sku)
    ).first()
    if existing is not None:
        raise Conflict(f"a part with SKU {data.sku} already exists")

    if data.unit_price_cents is not None:
        price = data.unit_price_cents
    else:
        price = price_from_cost(data.unit_cost_cents, data.markup_bp or DEFAULT_MARKUP_BP)
    part = Part(
        business_id=business_id,
        sku=data.sku,
        name=data.name.strip(),
        supplier=data.supplier,
        unit_cost_cents=data.unit_cost_cents,
        unit_price_cents=price,
        stock_on_hand=0,
        reorder_level=data.reorder_level,
    )
    db.add(part)
    db.flush()
    if data.opening_stock:
        _move(db, part, data.opening_stock, "received", note="Opening stock", recorded_by=actor_id)
    db.commit()
    return part


def update_part(db: Session, business_id: int, part_id: int, data: PartUpdate) -> Part:
    part = get_part(db, business_id, part_id)
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(part, field, value)
    db.commit()
    return part


def receive_stock(
    db: Session,
    business_id: int,
    part_id: int,
    quantity: int,
    unit_cost_cents: int | None = None,
    note: str | None = None,
    actor_id: int | None = None,
) -> Part:
    part = get_part(db, business_id, part_id)
    if unit_cost_cents is not None:
        part.unit_cost_cents = unit_cost_cents
    _move(db, part, quantity, "received", note=note, recorded_by=actor_id)
    db.commit()
    return part


def adjust_stock(
    db: Session,
    business_id: int,
    part_id: int,
    delta: int,
    reason: str,
    note: str | None = None,
    actor_id: int | None = None,
) -> Part:
    part = get_part(db, business_id, part_id)
    if part.stock_on_hand + delta < 0:
        raise Conflict(f"only {part.stock_on_hand} of {part.sku} in stock")
    _move(db, part, delta, reason, note=note, recorded_by=actor_id)
    audit_service.record(
        db, business_id, actor_id, "stock.adjusted", "part", part.id,
        {"delta": delta, "reason": reason},
    )
    db.commit()
    return part


def use_on_job(
    db: Session,
    business_id: int,
    part_id: int,
    job_id: int,
    quantity: int,
    add_to_job: bool = True,
    actor_id: int | None = None,
) -> Part:
    """Take stock for a job and, unless told otherwise, bill it on the job."""
    part = get_part(db, business_id, part_id)
    job = jobs_service.get_job(db, business_id, job_id)
    if part.stock_on_hand < quantity:
        raise Conflict(f"only {part.stock_on_hand} of {part.sku} in stock")
    _move(db, part, -quantity, "used", job_id=job.id, recorded_by=actor_id)
    if add_to_job:
        jobs_service.add_line_item(
            db,
            business_id,
            job.id,
            kind="part",
            description=part.name,
            quantity=quantity,
            unit_price_cents=part.unit_price_cents,
            part_id=part.id,
        )
    db.commit()
    return part


def list_movements(
    db: Session,
    business_id: int,
    params: PageParams,
    part_id: int | None = None,
    job_id: int | None = None,
) -> tuple[list[StockMovement], int]:
    stmt = select(StockMovement).where(StockMovement.business_id == business_id)
    if part_id is not None:
        stmt = stmt.where(StockMovement.part_id == part_id)
    if job_id is not None:
        stmt = stmt.where(StockMovement.job_id == job_id)
    return paginate(db, stmt.order_by(StockMovement.created_at.desc(), StockMovement.id.desc()), params)
