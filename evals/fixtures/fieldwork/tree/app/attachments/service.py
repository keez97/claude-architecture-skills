"""Attachments on customers, jobs, quotes and invoices."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.attachments import storage
from app.attachments.models import OWNER_KINDS, Attachment
from app.audit import service as audit_service
from app.core.errors import ValidationFailed, not_found
from app.customers import service as customers_service
from app.invoicing import service as invoicing_service
from app.jobs import service as jobs_service
from app.quotes import service as quotes_service

_OWNER_LOOKUPS = {
    "customer": customers_service.get_customer,
    "job": jobs_service.get_job,
    "quote": quotes_service.get_quote,
    "invoice": invoicing_service.get_invoice,
}


def _check_owner(db: Session, business_id: int, owner_kind: str, owner_id: int) -> None:
    """Make sure the record being attached to exists in this business."""
    if owner_kind not in OWNER_KINDS:
        raise ValidationFailed(f"owner_kind must be one of {', '.join(OWNER_KINDS)}")
    _OWNER_LOOKUPS[owner_kind](db, business_id, owner_id)


def add_attachment(
    db: Session,
    business_id: int,
    owner_kind: str,
    owner_id: int,
    filename: str,
    content_type: str,
    data: bytes,
    caption: str | None = None,
    actor_id: int | None = None,
) -> Attachment:
    _check_owner(db, business_id, owner_kind, owner_id)
    if content_type not in storage.ALLOWED_CONTENT_TYPES:
        raise ValidationFailed(f"files of type {content_type} cannot be attached")
    if not data:
        raise ValidationFailed("the file is empty")
    if len(data) > storage.MAX_ATTACHMENT_BYTES:
        limit_mb = storage.MAX_ATTACHMENT_BYTES // (1024 * 1024)
        raise ValidationFailed(f"the file is larger than {limit_mb} MB")

    key = storage.build_key(business_id, filename)
    storage.save(key, data)
    attachment = Attachment(
        business_id=business_id,
        owner_kind=owner_kind,
        owner_id=owner_id,
        filename=storage.safe_filename(filename),
        content_type=content_type,
        size_bytes=len(data),
        storage_key=key,
        caption=caption,
        uploaded_by=actor_id,
    )
    db.add(attachment)
    db.commit()
    return attachment


def get_attachment(db: Session, business_id: int, attachment_id: int) -> Attachment:
    attachment = db.execute(
        select(Attachment).where(
            Attachment.business_id == business_id, Attachment.id == attachment_id
        )
    ).scalar_one_or_none()
    if attachment is None:
        raise not_found("attachment", attachment_id)
    return attachment


def list_attachments(
    db: Session, business_id: int, owner_kind: str, owner_id: int
) -> list[Attachment]:
    _check_owner(db, business_id, owner_kind, owner_id)
    stmt = (
        select(Attachment)
        .where(
            Attachment.business_id == business_id,
            Attachment.owner_kind == owner_kind,
            Attachment.owner_id == owner_id,
        )
        .order_by(Attachment.created_at, Attachment.id)
    )
    return list(db.execute(stmt).scalars().all())


def read_content(db: Session, business_id: int, attachment_id: int) -> tuple[Attachment, bytes]:
    attachment = get_attachment(db, business_id, attachment_id)
    try:
        return attachment, storage.load(attachment.storage_key)
    except storage.StorageError as exc:
        raise not_found("attachment file", attachment_id) from exc


def delete_attachment(
    db: Session, business_id: int, attachment_id: int, actor_id: int | None = None
) -> None:
    attachment = get_attachment(db, business_id, attachment_id)
    key = attachment.storage_key
    audit_service.record(
        db, business_id, actor_id, "attachment.deleted", "attachment", attachment.id,
        {"owner_kind": attachment.owner_kind, "owner_id": attachment.owner_id,
         "filename": attachment.filename},
    )
    db.delete(attachment)
    db.commit()
    storage.delete(key)
