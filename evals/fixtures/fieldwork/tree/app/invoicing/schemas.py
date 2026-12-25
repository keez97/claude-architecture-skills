from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field


class InvoiceLineIn(BaseModel):
    kind: str = "labour"
    description: str = Field(min_length=1, max_length=255)
    quantity: float = Field(default=1.0, gt=0, le=10_000)
    unit_price_cents: int = Field(ge=0)
    taxable: bool = True


class InvoiceLineRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    position: int
    kind: str
    description: str
    quantity: float
    unit_price_cents: int
    taxable: bool
    amount_cents: int


class InvoiceCreate(BaseModel):
    customer_id: int
    notes: str | None = None
    discount_bp: int = Field(default=0, ge=0, le=10_000)
    due_on: date | None = None
    lines: list[InvoiceLineIn] = Field(min_length=1)


class InvoiceFromJob(BaseModel):
    notes: str | None = None
    due_on: date | None = None


class InvoiceLinesUpdate(BaseModel):
    lines: list[InvoiceLineIn] = Field(min_length=1)
    discount_bp: int | None = Field(default=None, ge=0, le=10_000)


class VoidRequest(BaseModel):
    reason: str = Field(min_length=2, max_length=255)


class InvoiceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    number: str
    customer_id: int
    job_id: int | None
    status: str
    currency: str
    issued_on: date
    due_on: date
    notes: str | None
    discount_bp: int
    tax_rate_bp: int
    subtotal_cents: int
    tax_cents: int
    discount_cents: int
    total_cents: int
    paid_cents: int
    balance_cents: int
    sent_at: datetime | None
    paid_at: datetime | None
    voided_at: datetime | None
    void_reason: str | None
    external_provider: str | None
    external_id: str | None
    external_url: str | None
    external_status: str | None
    exported_at: datetime | None
    created_at: datetime


class InvoiceDetail(InvoiceRead):
    lines: list[InvoiceLineRead]


class InvoiceText(BaseModel):
    number: str
    text: str
