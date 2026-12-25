from datetime import date

import pytest

from app.core import outbox
from app.core.errors import Conflict, ValidationFailed
from app.invoicing import numbering, totals
from app.invoicing import service as invoicing_service
from app.invoicing.schemas import InvoiceCreate, InvoiceLineIn
from tests.helpers import make_customer, make_finished_job, make_job, make_sent_invoice


class Line:
    def __init__(self, quantity, unit_price_cents, taxable=True):
        self.quantity = quantity
        self.unit_price_cents = unit_price_cents
        self.taxable = taxable


def test_totals_for_plain_lines():
    result = totals.compute_totals([Line(1.5, 6500), Line(1, 7400)], 0, 2000)
    assert result.subtotal_cents == 17150
    assert result.tax_cents == 3430
    assert result.total_cents == 20580


def test_totals_with_untaxed_line_and_discount():
    result = totals.compute_totals([Line(1, 10000), Line(1, 2500, taxable=False)], 0, 2000)
    assert result.tax_cents == 2000
    assert result.total_cents == 14500

    discounted = totals.compute_totals([Line(1, 10000)], 1000, 2000)
    assert discounted.subtotal_cents == 10000
    assert discounted.total_cents == 10800


def test_status_follows_what_has_been_paid():
    assert totals.status_for(10000, 0, was_sent=False) == "draft"
    assert totals.status_for(10000, 0, was_sent=True) == "sent"
    assert totals.status_for(10000, 4000, was_sent=True) == "partially_paid"
    assert totals.status_for(10000, 10000, was_sent=True) == "paid"


def test_due_date_skips_the_weekend():
    assert numbering.due_date(date(2025, 3, 3), 14) == date(2025, 3, 17)
    assert numbering.due_date(date(2025, 3, 1), 14) == date(2025, 3, 17)
    assert numbering.due_date(date(2025, 3, 2), 14) == date(2025, 3, 17)


def test_payment_reference_carries_check_digits():
    reference = numbering.payment_reference("INV-00042")
    assert reference.startswith("INV00042")
    assert numbering.reference_is_valid(reference)
    assert not numbering.reference_is_valid(reference[:-1] + ("0" if reference[-1] != "0" else "1"))


def test_invoice_from_job_copies_lines_and_numbers_in_sequence(db, business_id):
    customer = make_customer(db, business_id)
    first_job = make_finished_job(db, business_id, customer.id, lines=((1.5, 6500), (1.0, 7400)))
    second_job = make_finished_job(db, business_id, customer.id)

    first = invoicing_service.create_invoice_from_job(db, business_id, first_job.id)
    second = invoicing_service.create_invoice_from_job(db, business_id, second_job.id)

    assert (first.number, second.number) == ("INV-00001", "INV-00002")
    assert first.status == "draft"
    assert first.job_id == first_job.id
    assert [line.amount_cents for line in first.lines] == [9750, 7400]
    assert first.total_cents == 20580
    assert first.balance_cents == 20580


def test_a_job_is_invoiced_once_and_only_when_finished(db, business_id):
    customer = make_customer(db, business_id)
    unfinished = make_job(db, business_id, customer.id)
    with pytest.raises(Conflict):
        invoicing_service.create_invoice_from_job(db, business_id, unfinished.id)

    finished = make_finished_job(db, business_id, customer.id)
    invoicing_service.create_invoice_from_job(db, business_id, finished.id)
    with pytest.raises(Conflict):
        invoicing_service.create_invoice_from_job(db, business_id, finished.id)


def test_manual_invoice_and_editing_while_draft(db, business_id):
    customer = make_customer(db, business_id)
    invoice = invoicing_service.create_invoice(
        db,
        business_id,
        InvoiceCreate(
            customer_id=customer.id,
            lines=[InvoiceLineIn(description="Call-out", unit_price_cents=4500)],
        ),
    )
    assert invoice.total_cents == 5400

    invoice = invoicing_service.replace_lines(
        db,
        business_id,
        invoice.id,
        [InvoiceLineIn(description="Call-out", unit_price_cents=4500),
         InvoiceLineIn(description="Labour", quantity=0.5, unit_price_cents=6500)],
    )
    assert invoice.subtotal_cents == 7750


def test_sending_queues_the_invoice_email(db, business_id, outbound):
    invoice = make_sent_invoice(db, business_id)
    assert invoice.status == "sent"
    assert invoice.sent_at is not None

    messages = outbox.claim_batch(db, 10)
    assert [message.kind for message in messages] == ["invoice_email"]
    payload = messages[0].payload
    assert payload["to"] == "asha@example.com"
    assert payload["invoice_number"] == "INV-00001"
    assert "Total" in payload["invoice_text"]


def test_sending_needs_a_customer_email(db, business_id):
    customer = make_customer(db, business_id, email=None)
    job = make_finished_job(db, business_id, customer.id)
    invoice = invoicing_service.create_invoice_from_job(db, business_id, job.id)
    with pytest.raises(ValidationFailed):
        invoicing_service.send_invoice(db, business_id, invoice.id)


def test_sent_invoices_cannot_be_edited(db, business_id):
    invoice = make_sent_invoice(db, business_id)
    with pytest.raises(Conflict):
        invoicing_service.replace_lines(
            db, business_id, invoice.id, [InvoiceLineIn(description="Extra", unit_price_cents=100)]
        )


def test_void_needs_no_payments(db, business_id):
    invoice = make_sent_invoice(db, business_id)
    invoicing_service.apply_payment(db, business_id, invoice.id, 1000)
    with pytest.raises(Conflict):
        invoicing_service.void_invoice(db, business_id, invoice.id, "Raised in error")

    other = make_sent_invoice(db, business_id)
    voided = invoicing_service.void_invoice(db, business_id, other.id, "Raised in error")
    assert voided.status == "void"
    assert voided.void_reason == "Raised in error"


def test_overdue_lists_open_invoices_past_their_due_date(db, business_id):
    invoice = make_sent_invoice(db, business_id)
    assert invoicing_service.overdue(db, business_id) == []
    late = invoicing_service.overdue(db, business_id, on=date(2099, 1, 1))
    assert [item.id for item in late] == [invoice.id]


def test_invoice_text_endpoint(client, db, business_id):
    invoice = make_sent_invoice(db, business_id)
    response = client.get(f"/api/invoices/{invoice.id}/text")
    assert response.status_code == 200
    text = response.json()["text"]
    assert "Invoice INV-00001" in text
    assert "VAT at 20%" in text
    assert "£102.00" in text
