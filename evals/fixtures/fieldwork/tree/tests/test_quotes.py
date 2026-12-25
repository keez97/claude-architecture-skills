from datetime import timedelta

import pytest

from app.core.clock import today
from app.core.errors import Conflict, ValidationFailed
from app.jobs import service as jobs_service
from app.jobs.schemas import LineItemIn
from app.quotes import service as quotes_service
from app.quotes.schemas import QuoteCreate, QuoteLineIn, QuoteUpdate
from tests.helpers import make_customer


def make_quote(db, business_id, customer_id, **extra):
    data = QuoteCreate(
        customer_id=customer_id,
        title=extra.pop("title", "Bathroom refit"),
        lines=extra.pop(
            "lines",
            [
                QuoteLineIn(description="Strip out and refit", quantity=16, unit_price_cents=6500),
                QuoteLineIn(kind="part", description="Suite and brassware", unit_price_cents=142000),
            ],
        ),
        **extra,
    )
    return quotes_service.create_quote(db, business_id, data)


def test_create_quote_totals_and_deposit(db, business_id):
    customer = make_customer(db, business_id)
    quote = make_quote(db, business_id, customer.id, deposit_bp=2500)

    assert quote.reference == "Q-000001"
    assert quote.status == "draft"
    assert quote.subtotal_cents == 246000
    assert quote.tax_cents == 49200
    assert quote.total_cents == 295200
    assert quote.deposit_cents == 73800


def test_sending_sets_the_validity_date(db, business_id):
    customer = make_customer(db, business_id)
    quote = make_quote(db, business_id, customer.id)
    quote = quotes_service.mark_sent(db, business_id, quote.id)

    assert quote.status == "sent"
    assert quote.valid_until == today() + timedelta(days=30)


def test_a_quote_without_lines_cannot_be_sent(db, business_id):
    customer = make_customer(db, business_id)
    quote = make_quote(db, business_id, customer.id, lines=[])
    with pytest.raises(ValidationFailed):
        quotes_service.mark_sent(db, business_id, quote.id)


def test_accepting_creates_a_job_with_the_same_lines(db, business_id):
    customer = make_customer(db, business_id)
    quote = make_quote(db, business_id, customer.id, required_skills=["plumbing.bathroom"])
    quotes_service.mark_sent(db, business_id, quote.id)

    quote = quotes_service.accept_quote(db, business_id, quote.id)
    assert quote.status == "accepted"
    job = jobs_service.get_job(db, business_id, quote.job_id)
    assert job.quote_id == quote.id
    assert job.title == "Bathroom refit"
    assert job.required_skills == ["plumbing.bathroom"]
    assert [line.description for line in job.line_items] == ["Strip out and refit", "Suite and brassware"]
    assert job.total_cents == quote.total_cents


def test_only_sent_quotes_can_be_accepted(db, business_id):
    customer = make_customer(db, business_id)
    quote = make_quote(db, business_id, customer.id)
    with pytest.raises(Conflict):
        quotes_service.accept_quote(db, business_id, quote.id)


def test_declined_quote_keeps_the_reason(db, business_id):
    customer = make_customer(db, business_id)
    quote = make_quote(db, business_id, customer.id)
    quotes_service.mark_sent(db, business_id, quote.id)
    quote = quotes_service.decline_quote(db, business_id, quote.id, "Went with another firm")
    assert quote.status == "declined"
    assert quote.decline_reason == "Went with another firm"


def test_editing_a_sent_quote_starts_a_new_version(db, business_id):
    customer = make_customer(db, business_id)
    quote = make_quote(db, business_id, customer.id)
    quotes_service.mark_sent(db, business_id, quote.id)

    quote = quotes_service.update_quote(
        db,
        business_id,
        quote.id,
        QuoteUpdate(lines=[QuoteLineIn(description="Refit only", quantity=12, unit_price_cents=6500)]),
    )
    assert quote.version == 2
    assert quote.subtotal_cents == 78000


def test_quotes_past_their_validity_expire(db, business_id):
    customer = make_customer(db, business_id)
    quote = make_quote(db, business_id, customer.id)
    quotes_service.mark_sent(db, business_id, quote.id)

    assert quotes_service.expire_quotes(db, business_id, on=today() + timedelta(days=10)) == 0
    assert quotes_service.expire_quotes(db, business_id, on=today() + timedelta(days=31)) == 1
    assert quotes_service.get_quote(db, business_id, quote.id).status == "expired"


def test_quote_follows_changes_to_its_job(db, business_id):
    customer = make_customer(db, business_id)
    quote = make_quote(db, business_id, customer.id)
    quotes_service.mark_sent(db, business_id, quote.id)
    quote = quotes_service.accept_quote(db, business_id, quote.id)

    jobs_service.set_line_items(
        db,
        business_id,
        quote.job_id,
        [LineItemIn(description="Strip out and refit", quantity=18, unit_price_cents=6500)],
    )
    quote = quotes_service.get_quote(db, business_id, quote.id)
    assert quote.version == 2
    assert [line.quantity for line in quote.lines] == [18]
    assert quote.subtotal_cents == 117000


def test_cancelling_the_job_reopens_the_quote(db, business_id):
    customer = make_customer(db, business_id)
    quote = make_quote(db, business_id, customer.id)
    quotes_service.mark_sent(db, business_id, quote.id)
    quote = quotes_service.accept_quote(db, business_id, quote.id)

    jobs_service.cancel_job(db, business_id, quote.job_id, "Customer postponed")
    quote = quotes_service.get_quote(db, business_id, quote.id)
    assert quote.status == "sent"
    assert quote.job_id is None


def test_quote_detail_endpoint_shows_the_job(client, db, business_id):
    customer = make_customer(db, business_id)
    quote = make_quote(db, business_id, customer.id)
    client.post(f"/api/quotes/{quote.id}/send")
    response = client.post(f"/api/quotes/{quote.id}/accept")

    assert response.status_code == 200
    body = response.json()
    assert body["job_reference"] == "J-000001"
    assert body["job_status"] == "open"
