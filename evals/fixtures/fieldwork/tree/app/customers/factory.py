"""Builds the customer repository for a request."""

from sqlalchemy.orm import Session

from app.customers.repository import CustomerRepository
from app.customers.sql_repository import SqlCustomerRepository


class CustomerRepositoryFactory:
    """Chooses the repository implementation by backend name."""

    _backends: dict[str, type[CustomerRepository]] = {
        "sql": SqlCustomerRepository,
    }

    def __init__(self, backend: str = "sql"):
        if backend not in self._backends:
            raise ValueError(f"unknown customer repository backend: {backend}")
        self._backend = backend

    def create(self, session: Session) -> CustomerRepository:
        return self._backends[self._backend](session)


_factory = CustomerRepositoryFactory()


def get_customer_repository(session: Session) -> CustomerRepository:
    return _factory.create(session)
