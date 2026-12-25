"""Invoice totals.

An invoice is totalled as a whole. Amounts are carried at full precision and
rounded once, when the figures are written to the invoice.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from decimal import Decimal

from app.core.money import portion, round_cents, to_decimal


@dataclass(frozen=True)
class InvoiceTotals:
    subtotal_cents: int
    tax_cents: int
    discount_cents: int
    total_cents: int


def line_amount(quantity: float | Decimal, unit_price_cents: int) -> Decimal:
    """Value of a line at full precision."""
    return to_decimal(quantity) * unit_price_cents


def line_amount_cents(quantity: float | Decimal, unit_price_cents: int) -> int:
    """Value of a line as shown on the invoice."""
    return round_cents(line_amount(quantity, unit_price_cents))


def compute_totals(lines: Iterable, discount_bp: int, tax_rate_bp: int) -> InvoiceTotals:
    """Total an invoice from its lines.

    Each line needs `quantity`, `unit_price_cents` and `taxable`. Tax is
    charged on the taxable lines, and the invoice discount is then taken off
    the amount including tax.
    """
    subtotal = Decimal(0)
    taxable = Decimal(0)
    for line in lines:
        amount = line_amount(line.quantity, line.unit_price_cents)
        subtotal += amount
        if line.taxable:
            taxable += amount

    tax = portion(taxable, tax_rate_bp)
    gross = subtotal + tax
    discount = portion(gross, discount_bp)
    total = gross - discount
    return InvoiceTotals(
        subtotal_cents=round_cents(subtotal),
        tax_cents=round_cents(tax),
        discount_cents=round_cents(discount),
        total_cents=round_cents(total),
    )


def status_for(total_cents: int, paid_cents: int, was_sent: bool) -> str:
    """The status an invoice should have given what has been paid against it."""
    if total_cents > 0 and paid_cents >= total_cents:
        return "paid"
    if paid_cents > 0:
        return "partially_paid"
    return "sent" if was_sent else "draft"
