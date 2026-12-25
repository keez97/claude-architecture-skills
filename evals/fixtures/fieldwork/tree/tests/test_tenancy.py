import pytest

from app.core.errors import NotFound
from app.core.pagination import PageParams
from app.customers import service as customers_service
from app.invoicing import service as invoicing_service
from app.jobs import service as jobs_service
from tests.helpers import make_customer, make_job, make_sent_invoice


def test_customers_are_private_to_their_business(db, account, other_account):
    customer = make_customer(db, account.business_id, name="Asha Verma")

    with pytest.raises(NotFound):
        customers_service.get_customer(db, other_account.business_id, customer.id)
    listed, total = customers_service.list_customers(db, other_account.business_id)
    assert (listed, total) == ([], 0)


def test_jobs_are_private_to_their_business(db, account, other_account):
    customer = make_customer(db, account.business_id)
    job = make_job(db, account.business_id, customer.id)

    with pytest.raises(NotFound):
        jobs_service.get_job(db, other_account.business_id, job.id)
    with pytest.raises(NotFound):
        jobs_service.cancel_job(db, other_account.business_id, job.id, "Not ours")
    assert jobs_service.list_jobs(db, other_account.business_id, PageParams()) == ([], 0)


def test_invoices_are_private_to_their_business(client, db, account, other_account):
    invoice = make_sent_invoice(db, account.business_id)

    with pytest.raises(NotFound):
        invoicing_service.get_invoice(db, other_account.business_id, invoice.id)

    response = client.get(
        f"/api/invoices/{invoice.id}", headers={"Authorization": f"Bearer {other_account.token}"}
    )
    assert response.status_code == 404
    assert client.get(f"/api/invoices/{invoice.id}").status_code == 200
