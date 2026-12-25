"""Money helpers. Amounts are integer minor units (pence, cents) everywhere."""

from decimal import ROUND_HALF_UP, Decimal

BASIS_POINTS = Decimal(10_000)

CURRENCY_SYMBOLS = {"GBP": "£", "EUR": "€", "USD": "$"}


def to_decimal(value: int | float | str | Decimal) -> Decimal:
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


def round_cents(amount: Decimal) -> int:
    """Round a fractional amount of minor units half-up to a whole number."""
    return int(amount.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def portion(amount: Decimal | int, basis_points: int) -> Decimal:
    """`basis_points` of `amount`, unrounded. 2000 bp is 20%."""
    return to_decimal(amount) * Decimal(basis_points) / BASIS_POINTS


def format_money(cents: int, currency: str = "GBP") -> str:
    symbol = CURRENCY_SYMBOLS.get(currency, "")
    sign = "-" if cents < 0 else ""
    pounds, pence = divmod(abs(cents), 100)
    text = f"{sign}{symbol}{pounds:,}.{pence:02d}"
    return text if symbol else f"{text} {currency}"


def format_rate(basis_points: int) -> str:
    rate = Decimal(basis_points) / Decimal(100)
    return f"{rate.normalize():f}%"


def parse_money(text: str) -> int:
    """Parse '1,250.50' or '£12.5' into minor units."""
    cleaned = text.strip().replace(",", "")
    for symbol in CURRENCY_SYMBOLS.values():
        cleaned = cleaned.replace(symbol, "")
    return round_cents(Decimal(cleaned) * 100)
