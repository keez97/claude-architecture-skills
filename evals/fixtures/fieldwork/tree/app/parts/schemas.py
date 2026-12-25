from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.parts.models import MOVEMENT_REASONS


class PartCreate(BaseModel):
    sku: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=160)
    supplier: str | None = Field(default=None, max_length=120)
    unit_cost_cents: int = Field(default=0, ge=0)
    unit_price_cents: int | None = Field(default=None, ge=0)
    markup_bp: int | None = Field(default=None, ge=0, le=50_000)
    opening_stock: int = Field(default=0, ge=0)
    reorder_level: int = Field(default=0, ge=0)

    @field_validator("sku")
    @classmethod
    def clean_sku(cls, value: str) -> str:
        return value.strip().upper()


class PartUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    supplier: str | None = Field(default=None, max_length=120)
    unit_cost_cents: int | None = Field(default=None, ge=0)
    unit_price_cents: int | None = Field(default=None, ge=0)
    reorder_level: int | None = Field(default=None, ge=0)
    is_active: bool | None = None


class PartRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    sku: str
    name: str
    supplier: str | None
    unit_cost_cents: int
    unit_price_cents: int
    stock_on_hand: int
    reorder_level: int
    is_active: bool


class StockReceive(BaseModel):
    quantity: int = Field(gt=0, le=100_000)
    unit_cost_cents: int | None = Field(default=None, ge=0)
    note: str | None = Field(default=None, max_length=255)


class StockAdjust(BaseModel):
    delta: int
    reason: str = "adjustment"
    note: str | None = Field(default=None, max_length=255)

    @field_validator("delta")
    @classmethod
    def non_zero(cls, value: int) -> int:
        if value == 0:
            raise ValueError("delta must not be zero")
        return value

    @field_validator("reason")
    @classmethod
    def known_reason(cls, value: str) -> str:
        if value not in ("adjustment", "written_off", "returned"):
            raise ValueError("reason must be one of adjustment, written_off, returned")
        return value


class PartUse(BaseModel):
    job_id: int
    quantity: int = Field(gt=0, le=10_000)
    add_to_job: bool = True


class MovementRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    part_id: int
    delta: int
    reason: str
    job_id: int | None
    note: str | None
    recorded_by: int | None
    created_at: datetime

    @field_validator("reason")
    @classmethod
    def known_reason(cls, value: str) -> str:
        if value not in MOVEMENT_REASONS:
            raise ValueError("unknown movement reason")
        return value
