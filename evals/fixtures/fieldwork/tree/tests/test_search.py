import pytest

from app.core.errors import ValidationFailed
from app.customers import service as customers_service
from app.search import service as search_service
from tests.helpers import make_customer, make_job, make_sent_invoice


def test_reindex_then_search_by_name(db, business_id):
    make_customer(db, business_id, name="Greenbank Lettings")
    make_customer(db, business_id, name="Asha Verma")

    counts = search_service.reindex_business(db, business_id)
    assert counts["customers"] == 2

    hits = search_service.search(db, business_id, "greenbank")
    assert [(hit.kind, hit.title) for hit in hits] == [("customer", "Greenbank Lettings")]


def test_search_finds_jobs_and_invoices_by_reference(db, business_id):
    make_sent_invoice(db, business_id)
    search_service.reindex_business(db, business_id)

    job_hits = search_service.search(db, business_id, "j-000001")
    assert job_hits[0].kind == "job"
    assert job_hits[0].title == "J-000001 Annual boiler service"

    invoice_hits = search_service.search(db, business_id, "INV-00001", kinds=["invoice"])
    assert len(invoice_hits) == 1
    assert invoice_hits[0].title == "INV-00001 Asha Verma £102.00"


def test_kind_filter_narrows_results(db, business_id):
    customer = make_customer(db, business_id, name="Boiler House Ltd")
    make_job(db, business_id, customer.id, title="Boiler service")
    search_service.reindex_business(db, business_id)

    assert len(search_service.search(db, business_id, "boiler")) == 2
    assert [hit.kind for hit in search_service.search(db, business_id, "boiler", kinds=["job"])] == ["job"]
    with pytest.raises(ValidationFailed):
        search_service.search(db, business_id, "boiler", kinds=["payments"])


def test_reindex_drops_records_that_are_gone(db, business_id):
    customer = make_customer(db, business_id, name="Greenbank Lettings")
    search_service.reindex_business(db, business_id)
    customers_service.archive_customer(db, business_id, customer.id)

    counts = search_service.reindex_business(db, business_id)
    assert counts["removed"] == 1
    assert search_service.search(db, business_id, "greenbank") == []


def test_search_endpoint_and_minimum_length(client, db, business_id):
    make_customer(db, business_id, name="Mei-Ling Zhao")
    assert client.post("/api/search/reindex").status_code == 200

    response = client.get("/api/search", params={"q": "zhao"})
    assert response.status_code == 200
    assert [hit["title"] for hit in response.json()["hits"]] == ["Mei-Ling Zhao"]

    assert client.get("/api/search", params={"q": "z"}).status_code == 422
