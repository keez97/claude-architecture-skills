"""Storage interface for customers."""

from abc import ABC, abstractmethod

from app.customers.domain import Customer, CustomerChanges, CustomerQuery, NewCustomer


class CustomerRepository(ABC):
    """Everything the customers service needs from a customer store."""

    @abstractmethod
    def get(self, business_id: int, customer_id: int) -> Customer | None:
        """Return one customer, or None if the business has no such customer."""

    @abstractmethod
    def find_by_email(self, business_id: int, email: str) -> Customer | None:
        """Return the business's customer with this email address, if any."""

    @abstractmethod
    def find(self, business_id: int, query: CustomerQuery) -> tuple[list[Customer], int]:
        """Return one page of matching customers and the total match count."""

    @abstractmethod
    def add(self, business_id: int, customer: NewCustomer) -> Customer:
        """Store a new customer and return it with its id."""

    @abstractmethod
    def update(self, business_id: int, customer_id: int, changes: CustomerChanges) -> Customer | None:
        """Apply changes to a customer. Returns None if it does not exist."""

    @abstractmethod
    def set_archived(self, business_id: int, customer_id: int, archived: bool) -> Customer | None:
        """Archive or restore a customer. Returns None if it does not exist."""

    @abstractmethod
    def count(self, business_id: int, include_archived: bool = False) -> int:
        """Number of customers the business has."""
