from sqlalchemy import Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, TimestampMixin

TRADES = ("plumbing", "heating", "electrical", "drainage", "general")
REGIONS = ("england-wales", "scotland", "northern-ireland", "ireland")


class Business(Base, TimestampMixin):
    """A trade business using Fieldwork. This is the tenant."""

    __tablename__ = "businesses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    trade: Mapped[str] = mapped_column(String(40), default="general")
    email: Mapped[str] = mapped_column(String(255))
    phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    address_line1: Mapped[str | None] = mapped_column(String(160), nullable=True)
    city: Mapped[str | None] = mapped_column(String(80), nullable=True)
    postcode: Mapped[str | None] = mapped_column(String(12), nullable=True)
    region: Mapped[str] = mapped_column(String(40), default="england-wales")
    timezone: Mapped[str] = mapped_column(String(60), default="Europe/London")
    currency: Mapped[str] = mapped_column(String(3), default="GBP")
    tax_rate_bp: Mapped[int] = mapped_column(Integer, default=2000)
    tax_registration: Mapped[str | None] = mapped_column(String(40), nullable=True)
    invoice_prefix: Mapped[str] = mapped_column(String(10), default="INV")
    invoice_due_days: Mapped[int] = mapped_column(Integer, default=14)
    quote_valid_days: Mapped[int] = mapped_column(Integer, default=30)
    hourly_rate_cents: Mapped[int] = mapped_column(Integer, default=6500)
    callout_fee_cents: Mapped[int] = mapped_column(Integer, default=0)
