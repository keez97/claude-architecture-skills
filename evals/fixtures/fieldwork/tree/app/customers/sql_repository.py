"""SQLAlchemy implementation of the customer repository."""

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.customers import mappers
from app.customers.domain import Customer, CustomerChanges, CustomerQuery, NewCustomer
from app.customers.models import CustomerRecord
from app.customers.repository import CustomerRepository


class SqlCustomerRepository(CustomerRepository):
    def __init__(self, session: Session):
        self._session = session

    def _record(self, business_id: int, customer_id: int) -> CustomerRecord | None:
        stmt = select(CustomerRecord).where(
            CustomerRecord.business_id == business_id, CustomerRecord.id == customer_id
        )
        return self._session.execute(stmt).scalar_one_or_none()

    def get(self, business_id: int, customer_id: int) -> Customer | None:
        record = self._record(business_id, customer_id)
        return mappers.record_to_domain(record) if record else None

    def find_by_email(self, business_id: int, email: str) -> Customer | None:
        stmt = select(CustomerRecord).where(
            CustomerRecord.business_id == business_id,
            func.lower(CustomerRecord.email) == email.strip().lower(),
            CustomerRecord.is_archived.is_(False),
        )
        record = self._session.execute(stmt).scalars().first()
        return mappers.record_to_domain(record) if record else None

    def find(self, business_id: int, query: CustomerQuery) -> tuple[list[Customer], int]:
        stmt = select(CustomerRecord).where(CustomerRecord.business_id == business_id)
        if not query.include_archived:
            stmt = stmt.where(CustomerRecord.is_archived.is_(False))
        if query.kind:
            stmt = stmt.where(CustomerRecord.kind == query.kind)
        if query.text:
            pattern = f"%{query.text.strip()}%"
            stmt = stmt.where(
                or_(
                    CustomerRecord.name.ilike(pattern),
                    CustomerRecord.email.ilike(pattern),
                    CustomerRecord.phone.ilike(pattern),
                    CustomerRecord.postcode.ilike(pattern),
                )
            )
        total = self._session.execute(
            select(func.count()).select_from(stmt.subquery())
        ).scalar_one()
        rows = self._session.execute(
            stmt.order_by(CustomerRecord.name, CustomerRecord.id)
            .limit(query.limit)
            .offset(query.offset)
        ).scalars()
        return [mappers.record_to_domain(row) for row in rows], total

    def add(self, business_id: int, customer: NewCustomer) -> Customer:
        record = mappers.new_customer_to_record(business_id, customer)
        self._session.add(record)
        self._session.flush()
        return mappers.record_to_domain(record)

    def update(self, business_id: int, customer_id: int, changes: CustomerChanges) -> Customer | None:
        record = self._record(business_id, customer_id)
        if record is None:
            return None
        mappers.apply_changes_to_record(record, changes)
        self._session.flush()
        return mappers.record_to_domain(record)

    def set_archived(self, business_id: int, customer_id: int, archived: bool) -> Customer | None:
        record = self._record(business_id, customer_id)
        if record is None:
            return None
        record.is_archived = archived
        self._session.flush()
        return mappers.record_to_domain(record)

    def count(self, business_id: int, include_archived: bool = False) -> int:
        stmt = select(func.count(CustomerRecord.id)).where(
            CustomerRecord.business_id == business_id
        )
        if not include_archived:
            stmt = stmt.where(CustomerRecord.is_archived.is_(False))
        return self._session.execute(stmt).scalar_one()
