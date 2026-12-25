import json

from fastapi import APIRouter, Depends, Header
from sqlalchemy.orm import Session

from app.auth.dependencies import User, current_business_id, require_role
from app.core.db import get_db
from app.core.errors import ValidationFailed
from app.core.http import raw_body
from app.core.pagination import Page, PageParams, build_page, page_params
from app.payments import service, webhooks
from app.payments.schemas import (
    ChargeRequest,
    ManualPaymentRequest,
    PaymentLinkRead,
    PaymentRead,
    RefundRequest,
    WebhookAck,
)

router = APIRouter(tags=["payments"])


@router.get("/payments", response_model=Page[PaymentRead])
def list_payments(
    invoice_id: int | None = None,
    status: str | None = None,
    method: str | None = None,
    params: PageParams = Depends(page_params),
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    items, total = service.list_payments(
        db, business_id, params, invoice_id=invoice_id, status=status, method=method
    )
    return build_page(items, total, params)


@router.get("/payments/{payment_id}", response_model=PaymentRead)
def read_payment(
    payment_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.get_payment(db, business_id, payment_id)


@router.post("/invoices/{invoice_id}/charge", response_model=PaymentRead, status_code=201)
def charge_invoice(
    invoice_id: int,
    data: ChargeRequest,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.charge_invoice(
        db, user.business_id, invoice_id, data.source, data.amount_cents, actor_id=user.id
    )


@router.post("/invoices/{invoice_id}/payments", response_model=PaymentRead, status_code=201)
def record_manual_payment(
    invoice_id: int,
    data: ManualPaymentRequest,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.record_manual_payment(
        db,
        user.business_id,
        invoice_id,
        data.amount_cents,
        data.method,
        reference=data.reference,
        received_at=data.received_at,
        actor_id=user.id,
    )


@router.post("/invoices/{invoice_id}/payment-link", response_model=PaymentLinkRead, status_code=201)
def create_payment_link(
    invoice_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    payment, url = service.create_payment_link(db, user.business_id, invoice_id, actor_id=user.id)
    return {"payment": payment, "url": url}


@router.post("/payments/{payment_id}/refund", response_model=PaymentRead)
def refund_payment(
    payment_id: int,
    data: RefundRequest,
    user: User = Depends(require_role("owner")),
    db: Session = Depends(get_db),
):
    return service.request_refund(
        db, user.business_id, payment_id, data.reason, data.amount_cents, actor_id=user.id
    )


@router.post("/webhooks/payments", response_model=WebhookAck)
def payment_webhook(
    body: bytes = Depends(raw_body),
    signature: str | None = Header(default=None, alias="Paystream-Signature"),
    db: Session = Depends(get_db),
):
    webhooks.verify_signature(body, signature)
    try:
        event = json.loads(body)
    except ValueError as exc:
        raise ValidationFailed("webhook body is not JSON") from exc
    return {"received": True, "result": webhooks.handle_event(db, event)}
