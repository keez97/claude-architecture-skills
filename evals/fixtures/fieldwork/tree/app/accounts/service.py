"""Businesses (tenants): registration and business-level settings."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.accounts.models import Business
from app.accounts.schemas import BusinessRegister, BusinessUpdate
from app.audit import service as audit_service
from app.auth import service as auth_service
from app.core.config import settings
from app.core.errors import Conflict, not_found


def get_business(db: Session, business_id: int) -> Business:
    business = db.execute(select(Business).where(Business.id == business_id)).scalar_one_or_none()
    if business is None:
        raise not_found("business", business_id)
    return business


def list_business_ids(db: Session) -> list[int]:
    """Ids of every business, for scheduled work that runs across all of them."""
    return list(db.execute(select(Business.id).order_by(Business.id)).scalars().all())


def register_business(db: Session, data: BusinessRegister) -> tuple[Business, int, str]:
    """Create a business with its owner account and return a signed-in token."""
    if auth_service.email_in_use(db, data.email):
        raise Conflict("an account with this email already exists")

    business = Business(
        name=data.business_name.strip(),
        trade=data.trade,
        email=data.email,
        phone=data.phone,
        postcode=data.postcode.upper().strip() if data.postcode else None,
        region=data.region,
        timezone=settings.default_timezone,
        currency=settings.default_currency,
        tax_rate_bp=settings.default_tax_rate_bp,
        invoice_due_days=settings.invoice_due_days,
        quote_valid_days=settings.quote_valid_days,
    )
    db.add(business)
    db.flush()

    owner = auth_service.create_user(
        db,
        business.id,
        email=data.email,
        full_name=data.owner_name,
        role="owner",
        password=data.password,
        commit=False,
    )
    audit_service.record(db, business.id, owner.id, "business.registered", "business", business.id)
    db.commit()

    _, token = auth_service.authenticate(db, data.email, data.password)
    return business, owner.id, token


def update_business(
    db: Session, business_id: int, data: BusinessUpdate, actor_id: int | None = None
) -> Business:
    business = get_business(db, business_id)
    changes = data.model_dump(exclude_unset=True)
    if "postcode" in changes and changes["postcode"]:
        changes["postcode"] = changes["postcode"].upper().strip()
    if "invoice_prefix" in changes and changes["invoice_prefix"]:
        changes["invoice_prefix"] = changes["invoice_prefix"].upper().strip()
    for field, value in changes.items():
        setattr(business, field, value)
    audit_service.record(
        db, business_id, actor_id, "business.updated", "business", business_id,
        {"fields": sorted(changes)},
    )
    db.commit()
    return business
