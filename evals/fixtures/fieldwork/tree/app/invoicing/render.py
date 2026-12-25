"""Plain-text rendering of an invoice, used in the invoice email."""

from app.core.money import format_money, format_rate
from app.invoicing.models import Invoice
from app.invoicing.numbering import payment_reference

WIDTH = 64


def _row(label: str, value: str) -> str:
    return f"{label:<{WIDTH - len(value)}}{value}"


def _quantity(value: float) -> str:
    return f"{value:g}"


def render_invoice_text(
    invoice: Invoice,
    customer_name: str,
    customer_address: str,
    business_name: str,
    tax_registration: str | None = None,
) -> str:
    money = lambda cents: format_money(cents, invoice.currency)  # noqa: E731
    lines = [
        business_name,
        f"Invoice {invoice.number}",
        f"Issued {invoice.issued_on:%d %B %Y}    Due {invoice.due_on:%d %B %Y}",
    ]
    if tax_registration:
        lines.append(f"VAT registration {tax_registration}")
    lines += ["", f"To: {customer_name}"]
    if customer_address:
        lines.append(f"    {customer_address}")
    lines += ["", "-" * WIDTH]

    for line in invoice.lines:
        label = line.description
        if line.quantity != 1:
            label = f"{line.description} ({_quantity(line.quantity)} x {money(line.unit_price_cents)})"
        if len(label) > WIDTH - 14:
            label = label[: WIDTH - 17] + "..."
        lines.append(_row(label, money(line.amount_cents)))

    lines.append("-" * WIDTH)
    lines.append(_row("Subtotal", money(invoice.subtotal_cents)))
    lines.append(_row(f"VAT at {format_rate(invoice.tax_rate_bp)}", money(invoice.tax_cents)))
    if invoice.discount_cents:
        lines.append(
            _row(f"Discount ({format_rate(invoice.discount_bp)})", "-" + money(invoice.discount_cents))
        )
    lines.append(_row("Total", money(invoice.total_cents)))
    if invoice.paid_cents:
        lines.append(_row("Paid", money(invoice.paid_cents)))
        lines.append(_row("Balance due", money(invoice.balance_cents)))
    lines += ["", f"Payment reference: {payment_reference(invoice.number)}"]
    if invoice.notes:
        lines += ["", invoice.notes]
    return "\n".join(lines)
