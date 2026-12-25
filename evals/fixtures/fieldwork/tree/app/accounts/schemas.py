from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.accounts.models import REGIONS, TRADES


class BusinessRegister(BaseModel):
    business_name: str = Field(min_length=2, max_length=160)
    trade: str = "general"
    email: str = Field(max_length=255)
    phone: str | None = None
    postcode: str | None = None
    region: str = "england-wales"
    owner_name: str = Field(min_length=2, max_length=120)
    password: str

    @field_validator("trade")
    @classmethod
    def known_trade(cls, value: str) -> str:
        if value not in TRADES:
            raise ValueError(f"trade must be one of {', '.join(TRADES)}")
        return value

    @field_validator("region")
    @classmethod
    def known_region(cls, value: str) -> str:
        if value not in REGIONS:
            raise ValueError(f"region must be one of {', '.join(REGIONS)}")
        return value

    @field_validator("email")
    @classmethod
    def looks_like_email(cls, value: str) -> str:
        value = value.strip().lower()
        if "@" not in value or value.startswith("@") or value.endswith("@"):
            raise ValueError("not a valid email address")
        return value


class BusinessUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    phone: str | None = None
    address_line1: str | None = None
    city: str | None = None
    postcode: str | None = None
    region: str | None = None
    tax_rate_bp: int | None = Field(default=None, ge=0, le=5000)
    tax_registration: str | None = None
    invoice_prefix: str | None = Field(default=None, min_length=1, max_length=10)
    invoice_due_days: int | None = Field(default=None, ge=0, le=120)
    quote_valid_days: int | None = Field(default=None, ge=1, le=180)
    hourly_rate_cents: int | None = Field(default=None, ge=0)
    callout_fee_cents: int | None = Field(default=None, ge=0)

    @field_validator("region")
    @classmethod
    def known_region(cls, value: str | None) -> str | None:
        if value is not None and value not in REGIONS:
            raise ValueError(f"region must be one of {', '.join(REGIONS)}")
        return value


class BusinessRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    trade: str
    email: str
    phone: str | None
    address_line1: str | None
    city: str | None
    postcode: str | None
    region: str
    timezone: str
    currency: str
    tax_rate_bp: int
    tax_registration: str | None
    invoice_prefix: str
    invoice_due_days: int
    quote_valid_days: int
    hourly_rate_cents: int
    callout_fee_cents: int
    created_at: datetime


class RegistrationResult(BaseModel):
    business: BusinessRead
    owner_user_id: int
    token: str
