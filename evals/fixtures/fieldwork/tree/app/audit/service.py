"""Audit trail.

`record` adds an entry to the caller's transaction and does not commit, so an
entry exists exactly when the change it describes was committed.
"""

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit.models import AuditEntry
from app.core.pagination import PageParams, paginate


def record(
    db: Session,
    business_id: int,
    actor_id: int | None,
    action: str,
    entity: str,
    entity_id: int | None = None,
    detail: dict | None = None,
) -> AuditEntry:
    entry = AuditEntry(
        business_id=business_id,
        actor_id=actor_id,
        action=action,
        entity=entity,
        entity_id=entity_id,
        detail=detail,
    )
    db.add(entry)
    return entry


def list_entries(
    db: Session,
    business_id: int,
    params: PageParams,
    entity: str | None = None,
    entity_id: int | None = None,
    action_prefix: str | None = None,
    actor_id: int | None = None,
    since: datetime | None = None,
) -> tuple[list[AuditEntry], int]:
    stmt = select(AuditEntry).where(AuditEntry.business_id == business_id)
    if entity:
        stmt = stmt.where(AuditEntry.entity == entity)
    if entity_id is not None:
        stmt = stmt.where(AuditEntry.entity_id == entity_id)
    if action_prefix:
        stmt = stmt.where(AuditEntry.action.like(f"{action_prefix}%"))
    if actor_id is not None:
        stmt = stmt.where(AuditEntry.actor_id == actor_id)
    if since is not None:
        stmt = stmt.where(AuditEntry.created_at >= since)
    stmt = stmt.order_by(AuditEntry.created_at.desc(), AuditEntry.id.desc())
    return paginate(db, stmt, params)


def history_for(db: Session, business_id: int, entity: str, entity_id: int) -> list[AuditEntry]:
    """Everything recorded against one record, oldest first."""
    stmt = (
        select(AuditEntry)
        .where(
            AuditEntry.business_id == business_id,
            AuditEntry.entity == entity,
            AuditEntry.entity_id == entity_id,
        )
        .order_by(AuditEntry.created_at, AuditEntry.id)
    )
    return list(db.execute(stmt).scalars().all())
