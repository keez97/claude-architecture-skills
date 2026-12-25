from datetime import date

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.dependencies import User, current_business_id, require_role
from app.core.db import get_db
from app.crews import service
from app.crews.schemas import (
    CrewMemberCreate,
    CrewMemberRead,
    CrewMemberUpdate,
    SkillIn,
    TimeOffCreate,
    TimeOffRead,
)

router = APIRouter(prefix="/crew", tags=["crew"])


@router.get("", response_model=list[CrewMemberRead])
def list_members(
    include_inactive: bool = False,
    skill: str | None = None,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    if skill:
        return service.members_with_skill(db, business_id, skill.strip().lower())
    return service.list_members(db, business_id, active_only=not include_inactive)


@router.post("", response_model=CrewMemberRead, status_code=201)
def create_member(
    data: CrewMemberCreate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.create_member(db, user.business_id, data)


@router.get("/time-off", response_model=list[TimeOffRead])
def list_time_off(
    start: date | None = None,
    end: date | None = None,
    crew_member_id: int | None = None,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.list_time_off(db, business_id, crew_member_id, start, end)


@router.delete("/time-off/{time_off_id}", status_code=204)
def remove_time_off(
    time_off_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    service.remove_time_off(db, user.business_id, time_off_id)


@router.get("/{crew_member_id}", response_model=CrewMemberRead)
def read_member(
    crew_member_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.get_member(db, business_id, crew_member_id)


@router.patch("/{crew_member_id}", response_model=CrewMemberRead)
def update_member(
    crew_member_id: int,
    data: CrewMemberUpdate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.update_member(db, user.business_id, crew_member_id, data)


@router.put("/{crew_member_id}/skills", response_model=CrewMemberRead)
def set_skills(
    crew_member_id: int,
    skills: list[SkillIn],
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.set_skills(db, user.business_id, crew_member_id, skills)


@router.post("/{crew_member_id}/time-off", response_model=TimeOffRead, status_code=201)
def add_time_off(
    crew_member_id: int,
    data: TimeOffCreate,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.add_time_off(db, user.business_id, crew_member_id, data)
