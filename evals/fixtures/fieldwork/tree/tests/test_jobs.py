import pytest

from app.core.errors import Conflict, ValidationFailed
from app.core.pagination import PageParams
from app.customers import service as customers_service
from app.jobs import service as jobs_service
from app.jobs.schemas import JobUpdate, LineItemIn
from tests.helpers import make_customer, make_job


def test_create_job_prices_its_lines(db, business_id):
    customer = make_customer(db, business_id)
    job = make_job(db, business_id, customer.id, lines=((1.5, 6500), (1.0, 7400)))

    assert job.reference == "J-000001"
    assert job.status == "open"
    assert job.subtotal_cents == 17150
    assert job.tax_cents == 3430
    assert job.total_cents == 20580
    assert job.site_postcode == "M20 2WH"


def test_job_references_count_up_per_business(db, account, other_account):
    mine = make_customer(db, account.business_id)
    theirs = make_customer(db, other_account.business_id, name="Other Customer")

    first = make_job(db, account.business_id, mine.id)
    second = make_job(db, account.business_id, mine.id)
    elsewhere = make_job(db, other_account.business_id, theirs.id)

    assert (first.reference, second.reference) == ("J-000001", "J-000002")
    assert elsewhere.reference == "J-000001"


def test_jobs_cannot_be_raised_for_archived_customers(db, business_id):
    customer = make_customer(db, business_id)
    customers_service.archive_customer(db, business_id, customer.id)
    with pytest.raises(ValidationFailed):
        make_job(db, business_id, customer.id)


def test_replacing_line_items_reprices_the_job(db, business_id):
    customer = make_customer(db, business_id)
    job = make_job(db, business_id, customer.id)

    job = jobs_service.set_line_items(
        db,
        business_id,
        job.id,
        [
            LineItemIn(description="Labour", quantity=2, unit_price_cents=6500),
            LineItemIn(kind="part", description="Pump", unit_price_cents=8900, taxable=False),
        ],
    )
    assert [line.description for line in job.line_items] == ["Labour", "Pump"]
    assert job.subtotal_cents == 21900
    assert job.tax_cents == 2600


def test_changing_the_discount_reprices_the_job(db, business_id):
    customer = make_customer(db, business_id)
    job = make_job(db, business_id, customer.id, lines=((1.0, 10000),))
    job = jobs_service.update_job(db, business_id, job.id, JobUpdate(discount_bp=1000))
    assert job.discount_cents == 1000
    assert job.total_cents == 10800


def test_start_then_complete(db, business_id, outbound):
    customer = make_customer(db, business_id, email="asha@example.com")
    job = make_job(db, business_id, customer.id)
    outbound.calls.clear()

    job = jobs_service.start_job(db, business_id, job.id)
    assert job.status == "in_progress"
    job = jobs_service.complete_job(db, business_id, job.id)
    assert job.status == "completed"
    assert job.completed_at is not None

    assert len(outbound.emails) == 1
    assert "work completed" in outbound.emails[0].json["subject"]


def test_completed_job_cannot_be_started_again(db, business_id):
    customer = make_customer(db, business_id)
    job = make_job(db, business_id, customer.id)
    jobs_service.complete_job(db, business_id, job.id)
    with pytest.raises(Conflict):
        jobs_service.start_job(db, business_id, job.id)


def test_cancel_records_the_reason(db, business_id):
    customer = make_customer(db, business_id)
    job = make_job(db, business_id, customer.id)
    job = jobs_service.cancel_job(db, business_id, job.id, "Customer sold the house")
    assert job.status == "cancelled"
    assert job.cancel_reason == "Customer sold the house"

    job = jobs_service.reopen_job(db, business_id, job.id)
    assert job.status == "open"
    assert job.cancel_reason is None


def test_list_jobs_filters_and_pages(db, business_id):
    customer = make_customer(db, business_id)
    for index in range(3):
        make_job(db, business_id, customer.id, title=f"Radiator swap {index}")
    urgent = make_job(db, business_id, customer.id, title="No hot water", priority="urgent")

    page, total = jobs_service.list_jobs(db, business_id, PageParams(limit=2))
    assert total == 4
    assert len(page) == 2

    found, _ = jobs_service.list_jobs(db, business_id, PageParams(), priority="urgent")
    assert [job.id for job in found] == [urgent.id]

    found, _ = jobs_service.list_jobs(db, business_id, PageParams(), text="radiator")
    assert len(found) == 3


def test_notes_are_listed_oldest_first(db, account):
    customer = make_customer(db, account.business_id)
    job = make_job(db, account.business_id, customer.id)
    jobs_service.add_note(db, account.business_id, job.id, "Stopcock is under the sink", account.owner_id)
    jobs_service.add_note(db, account.business_id, job.id, "Customer out until 2pm", account.owner_id)

    notes = jobs_service.list_notes(db, account.business_id, job.id)
    assert [note.body for note in notes] == ["Stopcock is under the sink", "Customer out until 2pm"]


def test_job_detail_endpoint_includes_customer_and_lines(client, db, business_id):
    customer = make_customer(db, business_id, name="Daniel Whitlock")
    job = make_job(db, business_id, customer.id)

    response = client.get(f"/api/jobs/{job.id}")
    assert response.status_code == 200
    body = response.json()
    assert body["customer_name"] == "Daniel Whitlock"
    assert len(body["line_items"]) == 1
    assert body["quote_reference"] is None


def test_labour_estimate_uses_the_business_rate(client):
    response = client.post("/api/jobs/estimate/labour", json={"minutes": 90})
    assert response.status_code == 200
    assert response.json() == {
        "subtotal_cents": 9750,
        "discount_cents": 0,
        "tax_cents": 1950,
        "total_cents": 11700,
    }
