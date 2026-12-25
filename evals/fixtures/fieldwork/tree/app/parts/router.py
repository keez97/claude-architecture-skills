from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.dependencies import User, current_business_id, get_current_user, require_role
from app.core.db import get_db
from app.core.pagination import Page, PageParams, build_page, page_params
from app.parts import service
from app.parts.schemas import (
    MovementRead,
    PartCreate,
    PartRead,
    PartUpdate,
    PartUse,
    StockAdjust,
    StockReceive,
)

router = APIRouter(prefix="/parts", tags=["parts"])


@router.get("", response_model=Page[PartRead])
def list_parts(
    q: str | None = None,
    include_inactive: bool = False,
    params: PageParams = Depends(page_params),
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    items, total = service.list_parts(db, business_id, params, text=q, include_inactive=include_inactive)
    return build_page(items, total, params)


@router.post("", response_model=PartRead, status_code=201)
def create_part(
    data: PartCreate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.create_part(db, user.business_id, data, actor_id=user.id)


@router.get("/low-stock", response_model=list[PartRead])
def low_stock(
    business_id: int = Depends(current_business_id), db: Session = Depends(get_db)
):
    return service.low_stock(db, business_id)


@router.get("/movements", response_model=Page[MovementRead])
def list_movements(
    part_id: int | None = None,
    job_id: int | None = None,
    params: PageParams = Depends(page_params),
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    items, total = service.list_movements(db, business_id, params, part_id=part_id, job_id=job_id)
    return build_page(items, total, params)


@router.get("/{part_id}", response_model=PartRead)
def read_part(
    part_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.get_part(db, business_id, part_id)


@router.patch("/{part_id}", response_model=PartRead)
def update_part(
    part_id: int,
    data: PartUpdate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.update_part(db, user.business_id, part_id, data)


@router.post("/{part_id}/receive", response_model=PartRead)
def receive_stock(
    part_id: int,
    data: StockReceive,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.receive_stock(
        db, user.business_id, part_id, data.quantity, data.unit_cost_cents, data.note,
        actor_id=user.id,
    )


@router.post("/{part_id}/adjust", response_model=PartRead)
def adjust_stock(
    part_id: int,
    data: StockAdjust,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.adjust_stock(
        db, user.business_id, part_id, data.delta, data.reason, data.note, actor_id=user.id
    )


@router.post("/{part_id}/use", response_model=PartRead)
def use_on_job(
    part_id: int,
    data: PartUse,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return service.use_on_job(
        db, user.business_id, part_id, data.job_id, data.quantity, data.add_to_job,
        actor_id=user.id,
    )
