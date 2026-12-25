from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator


class QuoteLineIn(BaseModel):
    kind: str = "labour"
    description: str = Field(min_length=1, max_length=255)
    quantity: float = Field(default=1.0, gt=0, le=10_000)
    unit_price_cents: int = Field(ge=0)
    taxable: bool = True

    @field_validator("kind")
    @classmethod
    def known_kind(cls, value: str) -> str:
        if value not in ("labour", "part", "fee"):
            raise ValueError("kind must be one of labour, part, fee")
        return value


class QuoteLineRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    position: int
    kind: str
    description: str
    quantity: float
    unit_price_cents: int
    taxable: bool


class QuoteCreate(BaseModel):
    customer_id: int
    title: str = Field(min_length=2, max_length=200)
    description: str | None = None
    site_address: str | None = Field(default=None, max_length=255)
    site_postcode: str | None = Field(default=None, max_length=12)
    required_skills: list[str] = []
    estimated_minutes: int = Field(default=60, ge=15, le=2880)
    discount_bp: int = Field(default=0, ge=0, le=10_000)
    deposit_bp: int = Field(default=0, ge=0, le=10_000)
    lines: list[QuoteLineIn] = []

    @field_validator("required_skills")
    @classmethod
    def clean_skills(cls, value: list[str]) -> list[str]:
        return sorted({item.strip().lower() for item in value if item.strip()})


class QuoteUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = None
    site_address: str | None = Field(default=None, max_length=255)
    site_postcode: str | None = Field(default=None, max_length=12)
    estimated_minutes: int | None = Field(default=None, ge=15, le=2880)
    discount_bp: int | None = Field(default=None, ge=0, le=10_000)
    deposit_bp: int | None = Field(default=None, ge=0, le=10_000)
    lines: list[QuoteLineIn] | None = None


class QuoteRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    reference: str
    customer_id: int
    job_id: int | None
    title: str
    description: str | None
    status: str
    version: int
    site_address: str | None
    site_postcode: str | None
    required_skills: list[str]
    estimated_minutes: int
    discount_bp: int
    tax_rate_bp: int
    deposit_bp: int
    subtotal_cents: int
    discount_cents: int
    tax_cents: int
    total_cents: int
    deposit_cents: int
    valid_until: date | None
    sent_at: datetime | None
    accepted_at: datetime | None
    declined_at: datetime | None
    decline_reason: str | None
    created_at: datetime


class QuoteDetail(QuoteRead):
    lines: list[QuoteLineRead]
    job_reference: str | None = None
    job_status: str | None = None


class DeclineRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=255)
