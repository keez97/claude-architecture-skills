"""Pricing for job estimates and quotes.

Prices are worked out line by line: each line's discount and tax are rounded to
whole pence, and the totals are the sums of the lines, so the figures shown
against each line always add up to the total at the bottom.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from decimal import Decimal

from app.core.money import portion, round_cents, to_decimal

LABOUR_INCREMENT_MINUTES = 15
LABOUR_MINIMUM_MINUTES = 60


@dataclass(frozen=True)
class LineInput:
    quantity: Decimal
    unit_price_cents: int
    taxable: bool = True


@dataclass(frozen=True)
class PricedLine:
    gross_cents: int
    discount_cents: int
    net_cents: int
    tax_cents: int

    @property
    def total_cents(self) -> int:
        return self.net_cents + self.tax_cents


@dataclass(frozen=True)
class Totals:
    subtotal_cents: int
    discount_cents: int
    tax_cents: int
    total_cents: int
    lines: tuple[PricedLine, ...] = ()


def line_input(quantity: float | Decimal, unit_price_cents: int, taxable: bool = True) -> LineInput:
    return LineInput(to_decimal(quantity), unit_price_cents, taxable)


def price_line(line: LineInput, discount_bp: int, tax_rate_bp: int) -> PricedLine:
    """Price one line: discount first, then tax on the discounted amount."""
    gross = round_cents(line.quantity * line.unit_price_cents)
    discount = round_cents(portion(gross, discount_bp))
    net = gross - discount
    tax = round_cents(portion(net, tax_rate_bp)) if line.taxable else 0
    return PricedLine(gross_cents=gross, discount_cents=discount, net_cents=net, tax_cents=tax)


def price_lines(lines: Iterable[LineInput], discount_bp: int, tax_rate_bp: int) -> Totals:
    priced = tuple(price_line(line, discount_bp, tax_rate_bp) for line in lines)
    subtotal = sum(line.gross_cents for line in priced)
    discount = sum(line.discount_cents for line in priced)
    tax = sum(line.tax_cents for line in priced)
    return Totals(
        subtotal_cents=subtotal,
        discount_cents=discount,
        tax_cents=tax,
        total_cents=subtotal - discount + tax,
        lines=priced,
    )


def billable_minutes(minutes: int) -> int:
    """Labour is billed in 15-minute steps with a one-hour minimum."""
    if minutes <= LABOUR_MINIMUM_MINUTES:
        return LABOUR_MINIMUM_MINUTES
    steps, remainder = divmod(minutes, LABOUR_INCREMENT_MINUTES)
    if remainder:
        steps += 1
    return steps * LABOUR_INCREMENT_MINUTES


def labour_line(minutes: int, hourly_rate_cents: int, description: str = "Labour") -> dict:
    hours = Decimal(billable_minutes(minutes)) / Decimal(60)
    return {
        "kind": "labour",
        "description": description,
        "quantity": float(hours),
        "unit_price_cents": hourly_rate_cents,
        "taxable": True,
    }


def callout_line(fee_cents: int) -> dict:
    return {
        "kind": "fee",
        "description": "Call-out fee",
        "quantity": 1.0,
        "unit_price_cents": fee_cents,
        "taxable": True,
    }


def part_line(description: str, quantity: float, unit_price_cents: int, part_id: int | None = None) -> dict:
    return {
        "kind": "part",
        "description": description,
        "quantity": quantity,
        "unit_price_cents": unit_price_cents,
        "taxable": True,
        "part_id": part_id,
    }


def deposit_due(total_cents: int, deposit_bp: int) -> int:
    """Deposit to take when a quote is accepted, rounded to whole pence."""
    return round_cents(portion(total_cents, deposit_bp))
