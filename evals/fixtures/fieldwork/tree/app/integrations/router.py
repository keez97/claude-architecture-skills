from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.auth.dependencies import User, require_role
from app.core.db import get_db
from app.core.http import raw_body
from app.core.pagination import Page, PageParams, build_page, page_params
from app.integrations import service
from app.integrations.schemas import (
    ConnectionCreate,
    ConnectionRead,
    ExportBatchResult,
    ExportRead,
    RemoteStatusRead,
    WebhookResult,
)

router = APIRouter(tags=["accounting"])


@router.get("/accounting/connections", response_model=list[ConnectionRead])
def list_connections(
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.list_connections(db, user.business_id)


@router.post("/accounting/connections", response_model=ConnectionRead, status_code=201)
def connect(
    data: ConnectionCreate,
    user: User = Depends(require_role("owner")),
    db: Session = Depends(get_db),
):
    return service.connect(db, user.business_id, data, actor_id=user.id)


@router.delete("/accounting/connections/active", status_code=204)
def disconnect(
    user: User = Depends(require_role("owner")),
    db: Session = Depends(get_db),
):
    service.disconnect(db, user.business_id, actor_id=user.id)


@router.get("/accounting/exports", response_model=Page[ExportRead])
def list_exports(
    status: str | None = None,
    invoice_id: int | None = None,
    params: PageParams = Depends(page_params),
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    items, total = service.list_exports(
        db, user.business_id, params, status=status, entity_id=invoice_id
    )
    return build_page(items, total, params)


@router.post("/accounting/exports", response_model=ExportBatchResult)
def export_pending(
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    records, failed = service.export_pending(db, user.business_id, actor_id=user.id)
    return {"exported": len(records), "failed": failed, "records": records}


@router.post("/accounting/exports/invoices/{invoice_id}", response_model=ExportRead, status_code=201)
def export_invoice(
    invoice_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.export_invoice(db, user.business_id, invoice_id, actor_id=user.id)


@router.post("/accounting/invoices/{invoice_id}/sync", response_model=RemoteStatusRead)
def sync_status(
    invoice_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.sync_status(db, user.business_id, invoice_id)


@router.post("/webhooks/accounting/{provider}", response_model=WebhookResult)
def accounting_webhook(
    provider: str,
    request: Request,
    body: bytes = Depends(raw_body),
    db: Session = Depends(get_db),
):
    headers = {name.lower(): value for name, value in request.headers.items()}
    return {"received": True, "updated": service.handle_webhook(db, provider, body, headers)}
