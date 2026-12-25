"""Wording of the messages Fieldwork sends to customers and crew."""

from datetime import datetime

from app.core.money import format_money


def _when(moment: datetime) -> str:
    return moment.strftime("%a %d %b at %H:%M")


def _first_name(full_name: str) -> str:
    return full_name.split()[0] if full_name.strip() else "there"


# --- email ------------------------------------------------------------------

def welcome_email(customer_name: str, business_name: str, business_phone: str | None) -> tuple[str, str]:
    subject = f"Welcome to {business_name}"
    lines = [
        f"Hi {_first_name(customer_name)},",
        "",
        f"Thanks for choosing {business_name}. We've set up your details so that "
        "quotes, appointment updates and invoices reach you here.",
    ]
    if business_phone:
        lines += ["", f"If you need us, call {business_phone}."]
    lines += ["", business_name]
    return subject, "\n".join(lines)


def job_completed_email(
    customer_name: str, business_name: str, job_reference: str, job_title: str
) -> tuple[str, str]:
    subject = f"{business_name}: work completed ({job_reference})"
    body = "\n".join(
        [
            f"Hi {_first_name(customer_name)},",
            "",
            f"We've finished the work on \"{job_title}\" ({job_reference}).",
            "Your invoice will follow separately. If anything isn't right, reply to "
            "this email and we'll come back to you.",
            "",
            business_name,
        ]
    )
    return subject, body


def invoice_email(
    customer_name: str,
    business_name: str,
    invoice_number: str,
    total_cents: int,
    currency: str,
    due_on: str,
    invoice_text: str,
    pay_url: str | None = None,
) -> tuple[str, str]:
    subject = f"Invoice {invoice_number} from {business_name}"
    lines = [
        f"Hi {_first_name(customer_name)},",
        "",
        f"Please find invoice {invoice_number} for {format_money(total_cents, currency)}, "
        f"due on {due_on}.",
    ]
    if pay_url:
        lines += ["", f"Pay online: {pay_url}"]
    lines += ["", invoice_text, "", business_name]
    return subject, "\n".join(lines)


def payment_receipt_email(
    customer_name: str,
    business_name: str,
    invoice_number: str,
    amount_cents: int,
    currency: str,
    balance_cents: int,
) -> tuple[str, str]:
    subject = f"Receipt for invoice {invoice_number}"
    lines = [
        f"Hi {_first_name(customer_name)},",
        "",
        f"We've received your payment of {format_money(amount_cents, currency)} "
        f"against invoice {invoice_number}. Thank you.",
    ]
    if balance_cents > 0:
        lines += ["", f"Balance still to pay: {format_money(balance_cents, currency)}."]
    else:
        lines += ["", "This invoice is now paid in full."]
    lines += ["", business_name]
    return subject, "\n".join(lines)


# --- SMS --------------------------------------------------------------------

def crew_assigned_sms(job_reference: str, job_title: str, starts_at: datetime, address: str) -> str:
    return f"New job {job_reference}: {job_title}. {_when(starts_at)}, {address}."


def customer_booked_sms(business_name: str, starts_at: datetime, crew_name: str) -> str:
    return (
        f"{business_name}: your appointment is booked for {_when(starts_at)}. "
        f"{_first_name(crew_name)} will attend."
    )


def customer_rescheduled_sms(business_name: str, starts_at: datetime) -> str:
    return f"{business_name}: your appointment has moved to {_when(starts_at)}."


def crew_rescheduled_sms(job_reference: str, starts_at: datetime) -> str:
    return f"Job {job_reference} has moved to {_when(starts_at)}."


def customer_cancelled_sms(business_name: str, starts_at: datetime) -> str:
    return (
        f"{business_name}: your appointment on {_when(starts_at)} has been cancelled. "
        "We'll be in touch to rebook."
    )


def crew_cancelled_sms(job_reference: str, starts_at: datetime) -> str:
    return f"Job {job_reference} on {_when(starts_at)} has been cancelled."
