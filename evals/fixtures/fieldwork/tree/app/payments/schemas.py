from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.payments.models import MANUAL_METHODS


class ChargeRequest(BaseModel):
    source: str = Field(min_length=4, max_length=120, description="Card token from the payment form")
    amount_cents: int | None = Field(default=None, gt=0)


class ManualPaymentRequest(BaseModel):
    amount_cents: int = Field(gt=0)
    method: str
    reference: str | None = Field(default=None, max_length=80)
    received_at: datetime | None = None

    @field_validator("method")
    @classmethod
    def manual_method(cls, value: str) -> str:
        if value not in MANUAL_METHODS:
            raise ValueError(f"method must be one of {', '.join(MANUAL_METHODS)}")
        return value


class RefundRequest(BaseModel):
    amount_cents: int | None = Field(default=None, gt=0)
    reason: str = Field(min_length=2, max_length=255)


class PaymentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    invoice_id: int
    amount_cents: int
    currency: str
    method: str
    status: str
    reference: str | None
    provider_charge_id: str | None
    failure_reason: str | None
    refund_requested_cents: int
    refunded_cents: int
    received_at: datetime | None
    recorded_by: int | None
    created_at: datetime


class PaymentLinkRead(BaseModel):
    payment: PaymentRead
    url: str


class WebhookAck(BaseModel):
    received: bool = True
    result: str
