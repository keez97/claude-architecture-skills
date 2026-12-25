"""Per-business counters used for human-readable references (J-000123)."""

from sqlalchemy import ForeignKey, Integer, String, UniqueConstraint, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.core.db import Base


class Sequence(Base):
    __tablename__ = "sequences"
    __table_args__ = (UniqueConstraint("business_id", "name", name="uq_sequences_business_name"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    name: Mapped[str] = mapped_column(String(40))
    next_value: Mapped[int] = mapped_column(Integer, default=1)


def next_value(db: Session, business_id: int, name: str) -> int:
    """Return the next number in the business's named sequence and advance it."""
    row = db.execute(
        select(Sequence)
        .where(Sequence.business_id == business_id, Sequence.name == name)
        .with_for_update()
    ).scalar_one_or_none()
    if row is None:
        row = Sequence(business_id=business_id, name=name, next_value=1)
        db.add(row)
    value = row.next_value
    row.next_value = value + 1
    db.flush()
    return value


def format_reference(prefix: str, number: int, width: int = 6) -> str:
    return f"{prefix}-{number:0{width}d}"
