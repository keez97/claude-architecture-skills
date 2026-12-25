"""Conversions between the three shapes of a customer.

    API schema  <->  domain object  <->  database record
"""

from app.customers.domain import Customer, CustomerChanges, NewCustomer
from app.customers.models import CustomerRecord
from app.customers.schemas import CustomerCreate, CustomerRead, CustomerUpdate

_EDITABLE_FIELDS = (
    "name",
    "email",
    "phone",
    "address_line1",
    "address_line2",
    "city",
    "postcode",
    "notes",
    "kind",
)


# --- database record <-> domain -------------------------------------------

def record_to_domain(record: CustomerRecord) -> Customer:
    return Customer(
        id=record.id,
        business_id=record.business_id,
        name=record.name,
        email=record.email,
        phone=record.phone,
        address_line1=record.address_line1,
        address_line2=record.address_line2,
        city=record.city,
        postcode=record.postcode,
        notes=record.notes,
        kind=record.kind,
        is_archived=record.is_archived,
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


def new_customer_to_record(business_id: int, customer: NewCustomer) -> CustomerRecord:
    return CustomerRecord(
        business_id=business_id,
        name=customer.name,
        email=customer.email,
        phone=customer.phone,
        address_line1=customer.address_line1,
        address_line2=customer.address_line2,
        city=customer.city,
        postcode=customer.postcode,
        notes=customer.notes,
        kind=customer.kind,
        is_archived=False,
    )


def apply_changes_to_record(record: CustomerRecord, changes: CustomerChanges) -> None:
    for name in changes.fields:
        if name in _EDITABLE_FIELDS:
            setattr(record, name, changes.values[name])


# --- API schema <-> domain ------------------------------------------------

def create_schema_to_domain(payload: CustomerCreate) -> NewCustomer:
    return NewCustomer(
        name=payload.name.strip(),
        email=payload.email,
        phone=payload.phone.strip() if payload.phone else None,
        address_line1=payload.address_line1,
        address_line2=payload.address_line2,
        city=payload.city,
        postcode=payload.postcode,
        notes=payload.notes,
        kind=payload.kind,
    )


def update_schema_to_changes(payload: CustomerUpdate) -> CustomerChanges:
    values = payload.model_dump(exclude_unset=True)
    if values.get("name"):
        values["name"] = values["name"].strip()
    return CustomerChanges(values={k: v for k, v in values.items() if k in _EDITABLE_FIELDS})


def domain_to_schema(customer: Customer) -> CustomerRead:
    return CustomerRead(
        id=customer.id,
        name=customer.name,
        email=customer.email,
        phone=customer.phone,
        address_line1=customer.address_line1,
        address_line2=customer.address_line2,
        city=customer.city,
        postcode=customer.postcode,
        display_address=customer.display_address,
        notes=customer.notes,
        kind=customer.kind,
        is_archived=customer.is_archived,
        created_at=customer.created_at,
        updated_at=customer.updated_at,
    )


def domains_to_schemas(customers: list[Customer]) -> list[CustomerRead]:
    return [domain_to_schema(customer) for customer in customers]
