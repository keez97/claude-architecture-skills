"""Crew members, their skills and their time off."""

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import Conflict, ValidationFailed, not_found
from app.crews.models import CrewMember, CrewSkill, TimeOff
from app.crews.schemas import CrewMemberCreate, CrewMemberUpdate, SkillIn, TimeOffCreate


def _clean_postcode(value: str | None) -> str | None:
    if not value:
        return None
    return " ".join(value.upper().split())


def get_member(db: Session, business_id: int, crew_member_id: int) -> CrewMember:
    member = db.execute(
        select(CrewMember).where(
            CrewMember.business_id == business_id, CrewMember.id == crew_member_id
        )
    ).scalar_one_or_none()
    if member is None:
        raise not_found("crew member", crew_member_id)
    return member


def list_members(db: Session, business_id: int, active_only: bool = True) -> list[CrewMember]:
    stmt = select(CrewMember).where(CrewMember.business_id == business_id)
    if active_only:
        stmt = stmt.where(CrewMember.is_active.is_(True))
    return list(db.execute(stmt.order_by(CrewMember.name)).scalars().all())


def members_with_skill(db: Session, business_id: int, skill: str, min_level: int = 1) -> list[CrewMember]:
    stmt = (
        select(CrewMember)
        .join(CrewSkill, CrewSkill.crew_member_id == CrewMember.id)
        .where(
            CrewMember.business_id == business_id,
            CrewSkill.business_id == business_id,
            CrewMember.is_active.is_(True),
            CrewSkill.skill == skill,
            CrewSkill.level >= min_level,
        )
        .order_by(CrewMember.name)
    )
    return list(db.execute(stmt).scalars().all())


def create_member(db: Session, business_id: int, data: CrewMemberCreate) -> CrewMember:
    member = CrewMember(
        business_id=business_id,
        user_id=data.user_id,
        name=data.name.strip(),
        phone=data.phone,
        home_postcode=_clean_postcode(data.home_postcode),
        is_apprentice=data.is_apprentice,
        working_days=",".join(str(day) for day in data.working_days),
        day_start=data.day_start,
        day_end=data.day_end,
        lunch_minutes=data.lunch_minutes,
        max_daily_minutes=data.max_daily_minutes,
        takes_emergency_calls=data.takes_emergency_calls,
    )
    member.skills = _build_skills(business_id, data.skills)
    db.add(member)
    db.commit()
    return member


def update_member(
    db: Session, business_id: int, crew_member_id: int, data: CrewMemberUpdate
) -> CrewMember:
    member = get_member(db, business_id, crew_member_id)
    changes = data.model_dump(exclude_unset=True)
    if "working_days" in changes and changes["working_days"] is not None:
        changes["working_days"] = ",".join(str(day) for day in changes["working_days"])
    if "home_postcode" in changes:
        changes["home_postcode"] = _clean_postcode(changes["home_postcode"])
    for field, value in changes.items():
        setattr(member, field, value)
    if member.day_start >= member.day_end:
        raise ValidationFailed("day_start must be before day_end")
    db.commit()
    return member


def set_skills(
    db: Session, business_id: int, crew_member_id: int, skills: list[SkillIn]
) -> CrewMember:
    """Replace a crew member's skills with the given list."""
    member = get_member(db, business_id, crew_member_id)
    member.skills = _build_skills(business_id, skills)
    db.commit()
    return member


def _build_skills(business_id: int, skills: list[SkillIn]) -> list[CrewSkill]:
    seen: dict[str, CrewSkill] = {}
    for item in skills:
        key = item.skill.strip().lower()
        seen[key] = CrewSkill(
            business_id=business_id,
            skill=key,
            level=item.level,
            certified_until=item.certified_until,
        )
    return list(seen.values())


def add_time_off(
    db: Session, business_id: int, crew_member_id: int, data: TimeOffCreate
) -> TimeOff:
    member = get_member(db, business_id, crew_member_id)
    overlapping = db.execute(
        select(TimeOff).where(
            TimeOff.business_id == business_id,
            TimeOff.crew_member_id == member.id,
            TimeOff.starts_on <= data.ends_on,
            TimeOff.ends_on >= data.starts_on,
        )
    ).scalars().first()
    if overlapping is not None:
        raise Conflict("this overlaps time off that is already booked")
    entry = TimeOff(
        business_id=business_id,
        crew_member_id=member.id,
        starts_on=data.starts_on,
        ends_on=data.ends_on,
        reason=data.reason,
    )
    db.add(entry)
    db.commit()
    return entry


def list_time_off(
    db: Session,
    business_id: int,
    crew_member_id: int | None = None,
    start: date | None = None,
    end: date | None = None,
) -> list[TimeOff]:
    stmt = select(TimeOff).where(TimeOff.business_id == business_id)
    if crew_member_id is not None:
        stmt = stmt.where(TimeOff.crew_member_id == crew_member_id)
    if start is not None:
        stmt = stmt.where(TimeOff.ends_on >= start)
    if end is not None:
        stmt = stmt.where(TimeOff.starts_on <= end)
    return list(db.execute(stmt.order_by(TimeOff.starts_on)).scalars().all())


def remove_time_off(db: Session, business_id: int, time_off_id: int) -> None:
    entry = db.execute(
        select(TimeOff).where(TimeOff.business_id == business_id, TimeOff.id == time_off_id)
    ).scalar_one_or_none()
    if entry is None:
        raise not_found("time off", time_off_id)
    db.delete(entry)
    db.commit()
