"""Database outbox for side effects.

A caller adds a message in the same transaction as the change that causes it.
The worker (`worker/outbox_worker.py`) polls for pending messages and delivers
them, so a message is sent if and only if the change was committed.
"""

from datetime import datetime, timedelta

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.core.clock import utcnow
from app.core.config import settings
from app.core.db import Base

PENDING = "pending"
SENT = "sent"
FAILED = "failed"


class OutboxMessage(Base):
    __tablename__ = "outbox_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    kind: Mapped[str] = mapped_column(String(60))
    payload: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(20), default=PENDING, index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    available_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


def enqueue(
    db: Session, business_id: int, kind: str, payload: dict, delay_seconds: int = 0
) -> OutboxMessage:
    """Add a message to the current transaction. The caller commits."""
    message = OutboxMessage(
        business_id=business_id,
        kind=kind,
        payload=payload,
        status=PENDING,
        available_at=utcnow() + timedelta(seconds=delay_seconds),
    )
    db.add(message)
    db.flush()
    return message


def claim_batch(db: Session, limit: int) -> list[OutboxMessage]:
    """Lock and return up to `limit` messages that are due."""
    stmt = (
        select(OutboxMessage)
        .where(OutboxMessage.status == PENDING, OutboxMessage.available_at <= utcnow())
        .order_by(OutboxMessage.id)
        .limit(limit)
        .with_for_update(skip_locked=True)
    )
    return list(db.execute(stmt).scalars().all())


def mark_sent(message: OutboxMessage) -> None:
    message.status = SENT
    message.sent_at = utcnow()
    message.last_error = None


def mark_failed(message: OutboxMessage, error: str) -> None:
    """Record a failed attempt and schedule a retry with exponential backoff."""
    message.attempts += 1
    message.last_error = error[:2000]
    if message.attempts >= settings.outbox_max_attempts:
        message.status = FAILED
        return
    backoff = settings.outbox_retry_base_seconds * (2 ** (message.attempts - 1))
    message.available_at = utcnow() + timedelta(seconds=backoff)


def pending_count(db: Session, business_id: int) -> int:
    stmt = select(OutboxMessage.id).where(
        OutboxMessage.business_id == business_id, OutboxMessage.status == PENDING
    )
    return len(db.execute(stmt).all())
