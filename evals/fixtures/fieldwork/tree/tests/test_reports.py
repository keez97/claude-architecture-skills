from datetime import date, datetime, timedelta

import pytest

from app.core.clock import today
from app.core.errors import ValidationFailed
from app.invoicing import service as invoicing_service
from app.parts import service as parts_service
from app.parts.schemas import PartCreate
from app.payments import service as payments_service
from app.reports import queries
from app.reports import service as reports_service
from tests.helpers import make_customer, make_finished_job, make_job, make_sent_invoice


def this_month() -> tuple[datetime, datetime]:
    return reports_service.resolve_period("this_month", None, None)


def test_named_periods_resolve_to_half_open_ranges():
    on = date(2025, 5, 20)
    assert reports_service.resolve_period("this_month", None, None, on=on) == (
        datetime(2025, 5, 1), datetime(2025, 6, 1)
    )
    assert reports_service.resolve_period("last_quarter", None, None, on=on) == (
        datetime(2025, 1, 1), datetime(2025, 4, 1)
    )
    assert reports_service.resolve_period(None, date(2025, 5, 1), date(2025, 5, 7)) == (
        datetime(2025, 5, 1), datetime(2025, 5, 8)
    )
    with pytest.raises(ValidationFailed):
        reports_service.resolve_period("fortnight", None, None)


def test_revenue_by_customer_counts_finished_work(db, business_id):
    asha = make_customer(db, business_id, name="Asha Verma")
    daniel = make_customer(db, business_id, name="Daniel Whitlock")
    make_finished_job(db, business_id, asha.id, lines=((1.0, 10000),))
    make_finished_job(db, business_id, asha.id, lines=((1.0, 5000),))
    make_finished_job(db, business_id, daniel.id, lines=((1.0, 20000),))
    make_job(db, business_id, daniel.id, lines=((1.0, 99900),))

    start, end = this_month()
    rows = queries.revenue_by_customer(db, business_id, start, end)
    assert [(row["customer_name"], row["jobs"], row["total_cents"]) for row in rows] == [
        ("Daniel Whitlock", 1, 24000),
        ("Asha Verma", 2, 18000),
    ]


def test_revenue_endpoint_sorts_by_the_requested_column(client, db, business_id):
    asha = make_customer(db, business_id, name="Asha Verma")
    daniel = make_customer(db, business_id, name="Daniel Whitlock")
    make_finished_job(db, business_id, asha.id, lines=((1.0, 10000),))
    make_finished_job(db, business_id, daniel.id, lines=((1.0, 20000),))

    response = client.get(
        "/api/reports/revenue/customers", params={"sort": "customer_name", "descending": "false"}
    )
    assert response.status_code == 200
    assert [row["customer_name"] for row in response.json()] == ["Asha Verma", "Daniel Whitlock"]

    csv_response = client.get("/api/reports/revenue/customers.csv")
    lines = csv_response.text.strip().splitlines()
    assert lines[0] == "customer_name,jobs,net_cents,tax_cents,total_cents"
    assert lines[1] == "Daniel Whitlock,1,20000,4000,24000"


def test_revenue_by_month_groups_jobs(db, business_id):
    customer = make_customer(db, business_id)
    make_finished_job(db, business_id, customer.id, lines=((1.0, 10000),))
    make_finished_job(db, business_id, customer.id, lines=((1.0, 2500),))

    start, end = this_month()
    months = reports_service.revenue_by_month(db, business_id, start, end)
    assert months == [
        {
            "month": today().strftime("%Y-%m"),
            "jobs": 2,
            "net_cents": 12500,
            "tax_cents": 2500,
            "total_cents": 15000,
        }
    ]


def test_unbilled_work_lists_finished_jobs_without_an_invoice(db, business_id):
    customer = make_customer(db, business_id)
    waiting = make_finished_job(db, business_id, customer.id)
    billed = make_finished_job(db, business_id, customer.id)
    invoicing_service.create_invoice_from_job(db, business_id, billed.id)

    rows = reports_service.unbilled_work(db, business_id)
    assert [row["job_id"] for row in rows] == [waiting.id]
    assert rows[0]["days_waiting"] == 0


def test_aged_debtors_buckets_by_days_overdue(db, business_id):
    invoice = make_sent_invoice(db, business_id)
    payments_service.record_manual_payment(db, business_id, invoice.id, 200, "cash")

    current = reports_service.aged_debtors(db, business_id)
    assert current["total_balance_cents"] == 10000
    assert current["buckets"][0] == {"label": "Not yet due", "invoices": 1, "balance_cents": 10000}

    later = reports_service.aged_debtors(db, business_id, as_of=invoice.due_on + timedelta(days=45))
    assert later["buckets"][2] == {"label": "31-60 days", "invoices": 1, "balance_cents": 10000}
    assert later["customers"][0]["customer_name"] == "Asha Verma"


def test_payments_by_method(db, business_id):
    first = make_sent_invoice(db, business_id)
    second = make_sent_invoice(db, business_id)
    payments_service.record_manual_payment(db, business_id, first.id, 10200, "cash")
    payments_service.record_manual_payment(db, business_id, second.id, 5000, "cheque")

    start, end = reports_service.resolve_period("last_30_days", None, None)
    rows = queries.payments_by_method(db, business_id, start, end)
    assert [(row["method"], row["received_cents"]) for row in rows] == [("cash", 10200), ("cheque", 5000)]


def test_parts_usage_report(db, business_id):
    customer = make_customer(db, business_id)
    job = make_job(db, business_id, customer.id)
    valve = parts_service.create_part(
        db, business_id, PartCreate(sku="TRV-15", name="Radiator valve", unit_cost_cents=1150, opening_stock=10)
    )
    parts_service.use_on_job(db, business_id, valve.id, job.id, 3)

    start, end = reports_service.resolve_period("last_30_days", None, None)
    report = queries.parts_usage(db, business_id, start, end)
    assert report["units"] == 3
    assert report["parts"] == [
        {"sku": "TRV-15", "name": "Radiator valve", "units": 3, "cost_cents": 3450, "value_cents": 4485}
    ]


def test_dashboard_endpoint(client, db, business_id):
    make_sent_invoice(db, business_id)
    customer = make_customer(db, business_id, name="Daniel Whitlock")
    make_finished_job(db, business_id, customer.id, lines=((1.0, 5000),))

    response = client.get("/api/reports/dashboard")
    assert response.status_code == 200
    body = response.json()
    assert body["unbilled_jobs"] == 1
    assert body["unbilled_cents"] == 6000
    assert body["outstanding_cents"] == 10200
    assert body["overdue_cents"] == 0


def test_to_csv_keeps_column_order():
    text = reports_service.to_csv([{"b": 2, "a": 1, "c": 3}], ["a", "b"])
    assert text == "a,b\n1,2\n"
