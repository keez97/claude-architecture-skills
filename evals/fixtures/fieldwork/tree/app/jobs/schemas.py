from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.jobs.models import LINE_KINDS, PRIORITIES


class LineItemIn(BaseModel):
    kind: str = "labour"
    description: str = Field(min_length=1, max_length=255)
    quantity: float = Field(default=1.0, gt=0, le=10_000)
    unit_price_cents: int = Field(ge=0)
    taxable: bool = True
    part_id: int | None = None

    @field_validator("kind")
    @classmethod
    def known_kind(cls, value: str) -> str:
        if value not in LINE_KINDS:
            raise ValueError(f"kind must be one of {', '.join(LINE_KINDS)}")
        return value


class LineItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    position: int
    kind: str
    description: str
    quantity: float
    unit_price_cents: int
    taxable: bool
    part_id: int | None


def _check_priority(value: str | None) -> str | None:
    if value is not None and value not in PRIORITIES:
        raise ValueError(f"priority must be one of {', '.join(PRIORITIES)}")
    return value


def _clean_skills(value: list[str] | None) -> list[str] | None:
    if value is None:
        return None
    return sorted({item.strip().lower() for item in value if item.strip()})


class JobCreate(BaseModel):
    customer_id: int
    title: str = Field(min_length=2, max_length=200)
    description: str | None = None
    priority: str = "normal"
    site_address: str | None = Field(default=None, max_length=255)
    site_postcode: str | None = Field(default=None, max_length=12)
    access_notes: str | None = None
    required_skills: list[str] = []
    estimated_minutes: int = Field(default=60, ge=15, le=2880)
    discount_bp: int = Field(default=0, ge=0, le=10_000)
    line_items: list[LineItemIn] = []

    _priority = field_validator("priority")(_check_priority)
    _skills = field_validator("required_skills")(_clean_skills)


class JobUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = None
    priority: str | None = None
    site_address: str | None = Field(default=None, max_length=255)
    site_postcode: str | None = Field(default=None, max_length=12)
    access_notes: str | None = None
    required_skills: list[str] | None = None
    estimated_minutes: int | None = Field(default=None, ge=15, le=2880)
    discount_bp: int | None = Field(default=None, ge=0, le=10_000)

    _priority = field_validator("priority")(_check_priority)
    _skills = field_validator("required_skills")(_clean_skills)


class JobRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    reference: str
    customer_id: int
    quote_id: int | None
    title: str
    description: str | None
    status: str
    priority: str
    site_address: str | None
    site_postcode: str | None
    access_notes: str | None
    required_skills: list[str]
    estimated_minutes: int
    discount_bp: int
    tax_rate_bp: int
    subtotal_cents: int
    discount_cents: int
    tax_cents: int
    total_cents: int
    scheduled_start: datetime | None
    started_at: datetime | None
    completed_at: datetime | None
    cancelled_at: datetime | None
    cancel_reason: str | None
    created_at: datetime


class JobDetail(JobRead):
    line_items: list[LineItemRead]
    quote_reference: str | None = None
    customer_name: str | None = None


class CancelRequest(BaseModel):
    reason: str = Field(min_length=2, max_length=255)


class NoteCreate(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


class NoteRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    job_id: int
    author_id: int | None
    body: str
    created_at: datetime


class LabourEstimateRequest(BaseModel):
    minutes: int = Field(ge=1, le=2880)
    include_callout: bool = False


class EstimateRead(BaseModel):
    subtotal_cents: int
    discount_cents: int
    tax_cents: int
    total_cents: int
