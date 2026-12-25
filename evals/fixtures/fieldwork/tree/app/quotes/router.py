from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.dependencies import User, current_business_id, require_role
from app.core.db import get_db
from app.core.pagination import Page, PageParams, build_page, page_params
from app.quotes import service
from app.quotes.schemas import DeclineRequest, QuoteCreate, QuoteDetail, QuoteRead, QuoteUpdate

router = APIRouter(prefix="/quotes", tags=["quotes"])


def _detail(detail: dict) -> QuoteDetail:
    return QuoteDetail.model_validate(detail["quote"]).model_copy(
        update={"job_reference": detail["job_reference"], "job_status": detail["job_status"]}
    )


@router.get("", response_model=Page[QuoteRead])
def list_quotes(
    status: str | None = None,
    customer_id: int | None = None,
    params: PageParams = Depends(page_params),
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    items, total = service.list_quotes(db, business_id, params, status=status, customer_id=customer_id)
    return build_page(items, total, params)


@router.post("", response_model=QuoteDetail, status_code=201)
def create_quote(
    data: QuoteCreate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    quote = service.create_quote(db, user.business_id, data, actor_id=user.id)
    return _detail(service.get_quote_detail(db, user.business_id, quote.id))


@router.post("/expire", response_model=dict)
def expire_quotes(
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return {"expired": service.expire_quotes(db, user.business_id)}


@router.get("/{quote_id}", response_model=QuoteDetail)
def read_quote(
    quote_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return _detail(service.get_quote_detail(db, business_id, quote_id))


@router.patch("/{quote_id}", response_model=QuoteDetail)
def update_quote(
    quote_id: int,
    data: QuoteUpdate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    service.update_quote(db, user.business_id, quote_id, data, actor_id=user.id)
    return _detail(service.get_quote_detail(db, user.business_id, quote_id))


@router.post("/{quote_id}/send", response_model=QuoteRead)
def send_quote(
    quote_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.mark_sent(db, user.business_id, quote_id, actor_id=user.id)


@router.post("/{quote_id}/accept", response_model=QuoteDetail)
def accept_quote(
    quote_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    service.accept_quote(db, user.business_id, quote_id, actor_id=user.id)
    return _detail(service.get_quote_detail(db, user.business_id, quote_id))


@router.post("/{quote_id}/decline", response_model=QuoteRead)
def decline_quote(
    quote_id: int,
    data: DeclineRequest,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.decline_quote(db, user.business_id, quote_id, data.reason, actor_id=user.id)
