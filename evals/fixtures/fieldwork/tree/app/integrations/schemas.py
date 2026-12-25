from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Provider = Literal["xero", "quickbooks"]


class ConnectionCreate(BaseModel):
    provider: Provider
    external_org_id: str = Field(min_length=1, max_length=80)
    access_token: str = Field(min_length=1)
    refresh_token: str | None = None
    token_expires_at: datetime | None = None
    sales_account_code: str | None = Field(default=None, max_length=40)


class ConnectionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    provider: str
    external_org_id: str
    sales_account_code: str | None
    is_active: bool
    token_expires_at: datetime | None
    last_export_at: datetime | None
    created_at: datetime


class ExportRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    connection_id: int
    entity: str
    entity_id: int
    external_id: str | None
    status: str
    error: str | None
    created_at: datetime


class ExportBatchResult(BaseModel):
    exported: int
    failed: int
    records: list[ExportRead]


class RemoteStatusRead(BaseModel):
    invoice_id: int
    external_id: str
    remote_status: str
    local_equivalent: str | None
    in_step: bool


class WebhookResult(BaseModel):
    received: bool = True
    updated: int
