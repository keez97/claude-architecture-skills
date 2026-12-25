from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth.dependencies import User, current_business_id, get_current_user, require_role
from app.core.clock import start_of_day, today
from app.core.db import get_db
from app.scheduling import service
from app.scheduling.schemas import (
    AppointmentCreate,
    AppointmentRead,
    AssignmentResult,
    CancelAppointmentRequest,
    CertificateWarning,
    CheckRequest,
    CheckResult,
    DayBoard,
    FinishRequest,
    HolidayRead,
    RescheduleRequest,
    SlotRead,
)

router = APIRouter(prefix="/schedule", tags=["schedule"])


@router.get("/appointments", response_model=list[AppointmentRead])
def list_appointments(
    start: datetime | None = None,
    end: datetime | None = None,
    crew_member_id: int | None = None,
    job_id: int | None = None,
    include_cancelled: bool = False,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    start = start or start_of_day(today())
    end = end or start + timedelta(days=7)
    return service.list_appointments(
        db,
        business_id,
        start,
        end,
        crew_member_id=crew_member_id,
        job_id=job_id,
        include_cancelled=include_cancelled,
    )


@router.post("/appointments", response_model=AssignmentResult, status_code=201)
def assign(
    data: AppointmentCreate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    appointment, warnings = service.assign(
        db,
        user.business_id,
        data.job_id,
        data.crew_member_id,
        data.starts_at,
        duration_minutes=data.duration_minutes,
        notes=data.notes,
        earliest=data.earliest,
        latest=data.latest,
        actor_id=user.id,
    )
    return {"appointment": appointment, "warnings": warnings}


@router.post("/check", response_model=CheckResult)
def check(
    data: CheckRequest,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    problems, warnings = service.check(
        db, business_id, data.job_id, data.crew_member_id, data.starts_at, data.duration_minutes
    )
    return {"allowed": not problems, "problems": problems, "warnings": warnings}


@router.get("/slots", response_model=list[SlotRead])
def suggest_slots(
    job_id: int,
    start_day: date | None = None,
    days: int = Query(5, ge=1, le=21),
    crew_member_id: int | None = None,
    limit: int = Query(10, ge=1, le=50),
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.suggest_slots(
        db, business_id, job_id, start_day=start_day, days=days,
        crew_member_id=crew_member_id, limit=limit,
    )


@router.get("/board", response_model=DayBoard)
def day_board(
    day: date | None = None,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.day_board(db, business_id, day or today())


@router.get("/certificates", response_model=list[CertificateWarning])
def certificates_expiring(
    within_days: int = Query(30, ge=1, le=365),
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.certificates_expiring(db, business_id, within_days)


@router.get("/holidays", response_model=list[HolidayRead])
def holidays(
    year: int | None = None,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.holidays(db, business_id, year or today().year)


@router.get("/appointments/{appointment_id}", response_model=AppointmentRead)
def read_appointment(
    appointment_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.get_appointment(db, business_id, appointment_id)


@router.post("/appointments/{appointment_id}/reschedule", response_model=AssignmentResult)
def reschedule(
    appointment_id: int,
    data: RescheduleRequest,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    appointment, warnings = service.reschedule(
        db,
        user.business_id,
        appointment_id,
        data.starts_at,
        crew_member_id=data.crew_member_id,
        duration_minutes=data.duration_minutes,
        actor_id=user.id,
    )
    return {"appointment": appointment, "warnings": warnings}


@router.post("/appointments/{appointment_id}/cancel", response_model=AppointmentRead)
def cancel_appointment(
    appointment_id: int,
    data: CancelAppointmentRequest,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.cancel_appointment(
        db, user.business_id, appointment_id, data.reason, actor_id=user.id
    )


@router.post("/appointments/{appointment_id}/start", response_model=AppointmentRead)
def start_appointment(
    appointment_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return service.start_appointment(db, user.business_id, appointment_id, actor_id=user.id)


@router.post("/appointments/{appointment_id}/finish", response_model=AppointmentRead)
def finish_appointment(
    appointment_id: int,
    data: FinishRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return service.finish_appointment(
        db, user.business_id, appointment_id, notes=data.notes, actor_id=user.id
    )
