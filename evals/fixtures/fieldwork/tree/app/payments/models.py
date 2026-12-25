from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, TimestampMixin

METHODS = ("card", "link", "cash", "cheque", "bank_transfer")
MANUAL_METHODS = ("cash", "cheque", "bank_transfer")
STATUSES = ("pending", "succeeded", "failed", "partially_refunded", "refunded")


class Payment(Base, TimestampMixin):
    """Money received (or being collected) against an invoice."""

    __tablename__ = "payments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    invoice_id: Mapped[int] = mapped_column(ForeignKey("invoices.id"), index=True)
    amount_cents: Mapped[int] = mapped_column(Integer)
    currency: Mapped[str] = mapped_column(String(3), default="GBP")
    method: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    reference: Mapped[str | None] = mapped_column(String(80), nullable=True)

    provider_charge_id: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    provider_session_id: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    failure_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)

    refund_requested_cents: Mapped[int] = mapped_column(Integer, default=0)
    refunded_cents: Mapped[int] = mapped_column(Integer, default=0)

    received_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    recorded_by: Mapped[int | None] = mapped_column(Integer, nullable=True)
