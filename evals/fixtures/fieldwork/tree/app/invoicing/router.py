from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.dependencies import User, current_business_id, require_role
from app.core.db import get_db
from app.core.pagination import Page, PageParams, build_page, page_params
from app.invoicing import service
from app.invoicing.schemas import (
    InvoiceCreate,
    InvoiceDetail,
    InvoiceFromJob,
    InvoiceLinesUpdate,
    InvoiceRead,
    InvoiceText,
    VoidRequest,
)

router = APIRouter(prefix="/invoices", tags=["invoices"])


@router.get("", response_model=Page[InvoiceRead])
def list_invoices(
    status: str | None = None,
    customer_id: int | None = None,
    job_id: int | None = None,
    q: str | None = None,
    params: PageParams = Depends(page_params),
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    items, total = service.list_invoices(
        db, business_id, params, status=status, customer_id=customer_id, job_id=job_id, text=q
    )
    return build_page(items, total, params)


@router.post("", response_model=InvoiceDetail, status_code=201)
def create_invoice(
    data: InvoiceCreate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.create_invoice(db, user.business_id, data, actor_id=user.id)


@router.get("/overdue", response_model=list[InvoiceRead])
def overdue(
    business_id: int = Depends(current_business_id), db: Session = Depends(get_db)
):
    return service.overdue(db, business_id)


@router.post("/from-job/{job_id}", response_model=InvoiceDetail, status_code=201)
def create_from_job(
    job_id: int,
    data: InvoiceFromJob,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.create_invoice_from_job(
        db, user.business_id, job_id, notes=data.notes, due_on=data.due_on, actor_id=user.id
    )


@router.get("/{invoice_id}", response_model=InvoiceDetail)
def read_invoice(
    invoice_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.get_invoice(db, business_id, invoice_id)


@router.get("/{invoice_id}/text", response_model=InvoiceText)
def invoice_text(
    invoice_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    invoice = service.get_invoice(db, business_id, invoice_id)
    return {"number": invoice.number, "text": service.render_text(db, business_id, invoice_id)}


@router.put("/{invoice_id}/lines", response_model=InvoiceDetail)
def replace_lines(
    invoice_id: int,
    data: InvoiceLinesUpdate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.replace_lines(
        db, user.business_id, invoice_id, data.lines, data.discount_bp, actor_id=user.id
    )


@router.post("/{invoice_id}/send", response_model=InvoiceRead)
def send_invoice(
    invoice_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.send_invoice(db, user.business_id, invoice_id, actor_id=user.id)


@router.post("/{invoice_id}/void", response_model=InvoiceRead)
def void_invoice(
    invoice_id: int,
    data: VoidRequest,
    user: User = Depends(require_role("owner")),
    db: Session = Depends(get_db),
):
    return service.void_invoice(db, user.business_id, invoice_id, data.reason, actor_id=user.id)
