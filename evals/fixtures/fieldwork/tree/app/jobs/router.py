from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.dependencies import User, current_business_id, get_current_user, require_role
from app.core.db import get_db
from app.core.pagination import Page, PageParams, build_page, page_params
from app.jobs import service
from app.jobs.schemas import (
    CancelRequest,
    EstimateRead,
    JobCreate,
    JobDetail,
    JobRead,
    JobUpdate,
    LabourEstimateRequest,
    LineItemIn,
    NoteCreate,
    NoteRead,
)

router = APIRouter(prefix="/jobs", tags=["jobs"])


def _detail(detail: dict) -> JobDetail:
    job = detail["job"]
    return JobDetail.model_validate(job).model_copy(
        update={
            "customer_name": detail["customer_name"],
            "quote_reference": detail["quote_reference"],
        }
    )


@router.get("", response_model=Page[JobRead])
def list_jobs(
    status: str | None = None,
    customer_id: int | None = None,
    priority: str | None = None,
    q: str | None = None,
    params: PageParams = Depends(page_params),
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    items, total = service.list_jobs(
        db, business_id, params, status=status, customer_id=customer_id, priority=priority, text=q
    )
    return build_page(items, total, params)


@router.post("", response_model=JobDetail, status_code=201)
def create_job(
    data: JobCreate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    job = service.create_job(db, user.business_id, data, actor_id=user.id)
    return _detail(service.get_job_detail(db, user.business_id, job.id))


@router.post("/estimate/labour", response_model=EstimateRead)
def labour_estimate(
    data: LabourEstimateRequest,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.labour_estimate(db, business_id, data.minutes, data.include_callout)


@router.get("/{job_id}", response_model=JobDetail)
def read_job(
    job_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return _detail(service.get_job_detail(db, business_id, job_id))


@router.patch("/{job_id}", response_model=JobRead)
def update_job(
    job_id: int,
    data: JobUpdate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.update_job(db, user.business_id, job_id, data, actor_id=user.id)


@router.put("/{job_id}/line-items", response_model=JobDetail)
def set_line_items(
    job_id: int,
    items: list[LineItemIn],
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    service.set_line_items(db, user.business_id, job_id, items, actor_id=user.id)
    return _detail(service.get_job_detail(db, user.business_id, job_id))


@router.post("/{job_id}/start", response_model=JobRead)
def start_job(
    job_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return service.start_job(db, user.business_id, job_id, actor_id=user.id)


@router.post("/{job_id}/complete", response_model=JobRead)
def complete_job(
    job_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return service.complete_job(db, user.business_id, job_id, actor_id=user.id)


@router.post("/{job_id}/cancel", response_model=JobRead)
def cancel_job(
    job_id: int,
    data: CancelRequest,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.cancel_job(db, user.business_id, job_id, data.reason, actor_id=user.id)


@router.post("/{job_id}/reopen", response_model=JobRead)
def reopen_job(
    job_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.reopen_job(db, user.business_id, job_id, actor_id=user.id)


@router.get("/{job_id}/notes", response_model=list[NoteRead])
def list_notes(
    job_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.list_notes(db, business_id, job_id)


@router.post("/{job_id}/notes", response_model=NoteRead, status_code=201)
def add_note(
    job_id: int,
    data: NoteCreate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return service.add_note(db, user.business_id, job_id, data.body, author_id=user.id)
