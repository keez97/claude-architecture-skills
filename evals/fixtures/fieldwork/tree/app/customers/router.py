from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.dependencies import User, current_business_id, require_role
from app.core.db import get_db
from app.core.pagination import Page, PageParams, build_page, page_params
from app.customers import mappers, service
from app.customers.schemas import CustomerCreate, CustomerRead, CustomerUpdate

router = APIRouter(prefix="/customers", tags=["customers"])


@router.get("", response_model=Page[CustomerRead])
def list_customers(
    q: str | None = None,
    kind: str | None = None,
    include_archived: bool = False,
    params: PageParams = Depends(page_params),
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    customers, total = service.list_customers(
        db,
        business_id,
        text=q,
        kind=kind,
        include_archived=include_archived,
        limit=params.limit,
        offset=params.offset,
    )
    return build_page(mappers.domains_to_schemas(customers), total, params)


@router.post("", response_model=CustomerRead, status_code=201)
def create_customer(
    payload: CustomerCreate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return mappers.domain_to_schema(service.create_customer(db, user.business_id, payload))


@router.get("/{customer_id}", response_model=CustomerRead)
def read_customer(
    customer_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return mappers.domain_to_schema(service.get_customer(db, business_id, customer_id))


@router.patch("/{customer_id}", response_model=CustomerRead)
def update_customer(
    customer_id: int,
    payload: CustomerUpdate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return mappers.domain_to_schema(
        service.update_customer(db, user.business_id, customer_id, payload)
    )


@router.post("/{customer_id}/archive", response_model=CustomerRead)
def archive_customer(
    customer_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return mappers.domain_to_schema(service.archive_customer(db, user.business_id, customer_id))


@router.post("/{customer_id}/restore", response_model=CustomerRead)
def restore_customer(
    customer_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return mappers.domain_to_schema(service.restore_customer(db, user.business_id, customer_id))
