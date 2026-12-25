"""Customer domain objects, independent of storage and transport."""

from dataclasses import dataclass, field
from datetime import datetime


@dataclass
class Customer:
    id: int
    business_id: int
    name: str
    email: str | None
    phone: str | None
    address_line1: str | None
    address_line2: str | None
    city: str | None
    postcode: str | None
    notes: str | None
    kind: str
    is_archived: bool
    created_at: datetime
    updated_at: datetime

    @property
    def display_address(self) -> str:
        parts = [self.address_line1, self.address_line2, self.city, self.postcode]
        return ", ".join(part for part in parts if part)

    @property
    def can_receive_email(self) -> bool:
        return bool(self.email) and not self.is_archived

    @property
    def can_receive_sms(self) -> bool:
        return bool(self.phone) and not self.is_archived


@dataclass
class NewCustomer:
    name: str
    email: str | None = None
    phone: str | None = None
    address_line1: str | None = None
    address_line2: str | None = None
    city: str | None = None
    postcode: str | None = None
    notes: str | None = None
    kind: str = "residential"


@dataclass
class CustomerChanges:
    """Fields to change on an existing customer. Only `fields` are applied."""

    values: dict = field(default_factory=dict)

    @property
    def fields(self) -> list[str]:
        return sorted(self.values)

    def is_empty(self) -> bool:
        return not self.values


@dataclass(frozen=True)
class CustomerQuery:
    text: str | None = None
    kind: str | None = None
    include_archived: bool = False
    limit: int = 50
    offset: int = 0
