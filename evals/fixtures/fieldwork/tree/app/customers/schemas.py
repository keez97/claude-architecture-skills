from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from app.customers.models import CUSTOMER_KINDS


def _clean_email(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip().lower()
    if not value:
        return None
    if "@" not in value or value.startswith("@") or value.endswith("@"):
        raise ValueError("not a valid email address")
    return value


def _clean_postcode(value: str | None) -> str | None:
    if value is None:
        return None
    value = " ".join(value.upper().split())
    return value or None


class CustomerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    email: str | None = None
    phone: str | None = Field(default=None, max_length=40)
    address_line1: str | None = Field(default=None, max_length=160)
    address_line2: str | None = Field(default=None, max_length=160)
    city: str | None = Field(default=None, max_length=80)
    postcode: str | None = Field(default=None, max_length=12)
    notes: str | None = None
    kind: str = "residential"

    _email = field_validator("email")(_clean_email)
    _postcode = field_validator("postcode")(_clean_postcode)

    @field_validator("kind")
    @classmethod
    def known_kind(cls, value: str) -> str:
        if value not in CUSTOMER_KINDS:
            raise ValueError(f"kind must be one of {', '.join(CUSTOMER_KINDS)}")
        return value


class CustomerUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    email: str | None = None
    phone: str | None = Field(default=None, max_length=40)
    address_line1: str | None = Field(default=None, max_length=160)
    address_line2: str | None = Field(default=None, max_length=160)
    city: str | None = Field(default=None, max_length=80)
    postcode: str | None = Field(default=None, max_length=12)
    notes: str | None = None
    kind: str | None = None

    _email = field_validator("email")(_clean_email)
    _postcode = field_validator("postcode")(_clean_postcode)

    @field_validator("kind")
    @classmethod
    def known_kind(cls, value: str | None) -> str | None:
        if value is not None and value not in CUSTOMER_KINDS:
            raise ValueError(f"kind must be one of {', '.join(CUSTOMER_KINDS)}")
        return value


class CustomerRead(BaseModel):
    id: int
    name: str
    email: str | None
    phone: str | None
    address_line1: str | None
    address_line2: str | None
    city: str | None
    postcode: str | None
    display_address: str
    notes: str | None
    kind: str
    is_archived: bool
    created_at: datetime
    updated_at: datetime
