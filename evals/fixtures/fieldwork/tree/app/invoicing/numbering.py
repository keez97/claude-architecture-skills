"""Invoice numbers, due dates and payment references."""

from datetime import date, timedelta

from sqlalchemy.orm import Session

from app.core import sequences

NUMBER_WIDTH = 5


def next_invoice_number(db: Session, business_id: int, prefix: str) -> str:
    """Invoice numbers run in sequence with no gaps per business, as HMRC expects."""
    number = sequences.next_value(db, business_id, "invoice")
    return sequences.format_reference(prefix or "INV", number, width=NUMBER_WIDTH)


def due_date(issued_on: date, due_days: int) -> date:
    """Due date `due_days` after issue, moved to Monday if it lands on a weekend."""
    due = issued_on + timedelta(days=due_days)
    if due.weekday() == 5:
        due += timedelta(days=2)
    elif due.weekday() == 6:
        due += timedelta(days=1)
    return due


def payment_reference(invoice_number: str) -> str:
    """A bank-transfer reference with two check digits, e.g. 'INV0004271'.

    The check digits are the ISO 7064 mod 97-10 digits of the numeric part,
    so a mistyped reference can be spotted when reconciling the bank feed.
    """
    letters = "".join(ch for ch in invoice_number if ch.isalpha()).upper()
    digits = "".join(ch for ch in invoice_number if ch.isdigit()) or "0"
    check = 98 - (int(digits) * 100) % 97
    return f"{letters}{digits}{check:02d}"


def reference_is_valid(reference: str) -> bool:
    digits = "".join(ch for ch in reference if ch.isdigit())
    if len(digits) < 3:
        return False
    return int(digits) % 97 == 1
