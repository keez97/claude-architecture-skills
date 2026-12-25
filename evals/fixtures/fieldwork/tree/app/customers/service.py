"""Customers service. Other modules use these functions to read customers."""

from sqlalchemy.orm import Session

from app.accounts import service as accounts_service
from app.core.errors import not_found
from app.customers import mappers
from app.customers.domain import Customer, CustomerQuery
from app.customers.factory import get_customer_repository
from app.customers.schemas import CustomerCreate, CustomerUpdate
from app.notifications import email, templates


def get_customer(db: Session, business_id: int, customer_id: int) -> Customer:
    customer = get_customer_repository(db).get(business_id, customer_id)
    if customer is None:
        raise not_found("customer", customer_id)
    return customer


def find_by_email(db: Session, business_id: int, email_address: str) -> Customer | None:
    return get_customer_repository(db).find_by_email(business_id, email_address)


def list_customers(
    db: Session,
    business_id: int,
    text: str | None = None,
    kind: str | None = None,
    include_archived: bool = False,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Customer], int]:
    query = CustomerQuery(
        text=text, kind=kind, include_archived=include_archived, limit=limit, offset=offset
    )
    return get_customer_repository(db).find(business_id, query)


def count_customers(db: Session, business_id: int) -> int:
    return get_customer_repository(db).count(business_id)


def create_customer(db: Session, business_id: int, payload: CustomerCreate) -> Customer:
    repository = get_customer_repository(db)
    customer = repository.add(business_id, mappers.create_schema_to_domain(payload))
    if customer.can_receive_email:
        business = accounts_service.get_business(db, business_id)
        subject, body = templates.welcome_email(customer.name, business.name, business.phone)
        email.send_email(customer.email, subject, body, reply_to=business.email)
    db.commit()
    return customer


def update_customer(
    db: Session, business_id: int, customer_id: int, payload: CustomerUpdate
) -> Customer:
    repository = get_customer_repository(db)
    customer = repository.update(business_id, customer_id, mappers.update_schema_to_changes(payload))
    if customer is None:
        raise not_found("customer", customer_id)
    db.commit()
    return customer


def archive_customer(db: Session, business_id: int, customer_id: int) -> Customer:
    customer = get_customer_repository(db).set_archived(business_id, customer_id, True)
    if customer is None:
        raise not_found("customer", customer_id)
    db.commit()
    return customer


def restore_customer(db: Session, business_id: int, customer_id: int) -> Customer:
    customer = get_customer_repository(db).set_archived(business_id, customer_id, False)
    if customer is None:
        raise not_found("customer", customer_id)
    db.commit()
    return customer
