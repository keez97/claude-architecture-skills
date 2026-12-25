"""Delivery of outbox messages.

The worker calls `deliver` for each message it claims. Each message kind has a
handler that turns the stored payload into an email or a text.
"""

from collections.abc import Callable

from app.notifications import email, templates

Handler = Callable[[dict], None]


class UnknownMessageKind(Exception):
    pass


def _deliver_invoice_email(payload: dict) -> None:
    subject, body = templates.invoice_email(
        customer_name=payload["customer_name"],
        business_name=payload["business_name"],
        invoice_number=payload["invoice_number"],
        total_cents=payload["total_cents"],
        currency=payload["currency"],
        due_on=payload["due_on"],
        invoice_text=payload["invoice_text"],
        pay_url=payload.get("pay_url"),
    )
    email.send_email(payload["to"], subject, body, reply_to=payload.get("reply_to"))


def _deliver_payment_receipt(payload: dict) -> None:
    subject, body = templates.payment_receipt_email(
        customer_name=payload["customer_name"],
        business_name=payload["business_name"],
        invoice_number=payload["invoice_number"],
        amount_cents=payload["amount_cents"],
        currency=payload["currency"],
        balance_cents=payload["balance_cents"],
    )
    email.send_email(payload["to"], subject, body, reply_to=payload.get("reply_to"))


HANDLERS: dict[str, Handler] = {
    "invoice_email": _deliver_invoice_email,
    "payment_receipt": _deliver_payment_receipt,
}


def deliver(kind: str, payload: dict) -> None:
    handler = HANDLERS.get(kind)
    if handler is None:
        raise UnknownMessageKind(kind)
    handler(payload)


def known_kinds() -> list[str]:
    return sorted(HANDLERS)
