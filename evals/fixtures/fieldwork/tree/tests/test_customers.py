import pytest

from app.core.errors import NotFound
from app.customers import service as customers_service
from app.customers.schemas import CustomerUpdate
from tests.helpers import make_customer


def test_create_and_read_customer_through_the_api(client):
    response = client.post(
        "/api/customers",
        json={"name": "Daniel Whitlock", "postcode": "sk4 4nt", "address_line1": "3 Heaton Moor Road"},
    )
    assert response.status_code == 201
    body = response.json()
    assert body["postcode"] == "SK4 4NT"
    assert body["display_address"] == "3 Heaton Moor Road, SK4 4NT"

    fetched = client.get(f"/api/customers/{body['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["name"] == "Daniel Whitlock"


def test_list_customers_filters_by_text(db, business_id):
    make_customer(db, business_id, name="Asha Verma")
    make_customer(db, business_id, name="Greenbank Lettings", kind="landlord")

    found, total = customers_service.list_customers(db, business_id, text="green")
    assert total == 1
    assert found[0].name == "Greenbank Lettings"

    landlords, _ = customers_service.list_customers(db, business_id, kind="landlord")
    assert [customer.name for customer in landlords] == ["Greenbank Lettings"]


def test_update_changes_only_the_given_fields(db, business_id):
    customer = make_customer(db, business_id, phone="0161 496 0101")
    updated = customers_service.update_customer(
        db, business_id, customer.id, CustomerUpdate(notes="Key with neighbour at 16")
    )
    assert updated.notes == "Key with neighbour at 16"
    assert updated.phone == "0161 496 0101"


def test_archived_customers_drop_out_of_the_default_list(db, business_id):
    customer = make_customer(db, business_id)
    customers_service.archive_customer(db, business_id, customer.id)

    visible, _ = customers_service.list_customers(db, business_id)
    everyone, _ = customers_service.list_customers(db, business_id, include_archived=True)
    assert visible == []
    assert [item.id for item in everyone] == [customer.id]
    assert customers_service.count_customers(db, business_id) == 0


def test_new_customer_with_email_gets_a_welcome_message(db, business_id, outbound):
    make_customer(db, business_id, name="Mei-Ling Zhao", email="Mei@Example.com")

    assert len(outbound.emails) == 1
    message = outbound.emails[0].json
    assert message["to"] == ["mei@example.com"]
    assert "Welcome to Brightwater Plumbing" in message["subject"]


def test_new_customer_without_email_gets_no_message(db, business_id, outbound):
    make_customer(db, business_id, email=None)
    assert outbound.emails == []


def test_unknown_customer_is_not_found(db, business_id):
    with pytest.raises(NotFound):
        customers_service.get_customer(db, business_id, 9999)
