"""Scheduling: putting crew members on jobs.

This module loads crew, jobs and the diary, turns them into the plain objects
in `rules.py`, and applies the result. The rules themselves live in `rules.py`.
"""

from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.accounts import service as accounts_service
from app.audit import service as audit_service
from app.core.clock import end_of_day, start_of_day, today, utcnow
from app.core.errors import Conflict, ValidationFailed, not_found
from app.crews import service as crews_service
from app.customers import service as customers_service
from app.jobs import service as jobs_service
from app.notifications import sms, templates
from app.scheduling import rules
from app.scheduling.models import ACTIVE_STATUSES, Appointment

# --- building rule inputs ----------------------------------------------------

def _profile(db: Session, business_id: int, member) -> rules.CrewProfile:
    horizon_start = today() - timedelta(days=1)
    time_off = crews_service.list_time_off(db, business_id, member.id, start=horizon_start)
    return rules.CrewProfile(
        crew_member_id=member.id,
        name=member.name,
        pattern=rules.WorkingPattern.from_strings(
            member.working_days,
            member.day_start,
            member.day_end,
            lunch_minutes=member.lunch_minutes,
            max_daily_minutes=member.max_daily_minutes,
            takes_emergency_calls=member.takes_emergency_calls,
        ),
        skills=tuple(
            rules.SkillGrant(skill.skill, skill.level, skill.certified_until)
            for skill in member.skills
        ),
        home_postcode=member.home_postcode,
        time_off=tuple((entry.starts_on, entry.ends_on) for entry in time_off),
        is_apprentice=member.is_apprentice,
    )


def _requirement(
    job,
    region: str,
    duration_minutes: int | None = None,
    earliest: datetime | None = None,
    latest: datetime | None = None,
) -> rules.JobRequirement:
    return rules.JobRequirement(
        job_id=job.id,
        duration_minutes=duration_minutes or job.estimated_minutes,
        postcode=job.site_postcode,
        required_skills=rules.parse_requirements(job.required_skills or []),
        priority=job.priority,
        earliest=earliest,
        latest=latest,
        region=region,
    )


def _diary(
    db: Session,
    business_id: int,
    crew_member_id: int,
    start: datetime,
    end: datetime,
    exclude_appointment_id: int | None = None,
) -> list[rules.Booking]:
    stmt = select(Appointment).where(
        Appointment.business_id == business_id,
        Appointment.crew_member_id == crew_member_id,
        Appointment.status.in_(ACTIVE_STATUSES),
        Appointment.starts_at < end,
        Appointment.ends_at > start,
    )
    if exclude_appointment_id is not None:
        stmt = stmt.where(Appointment.id != exclude_appointment_id)
    return [
        rules.Booking(
            window=rules.TimeWindow(row.starts_at, row.ends_at),
            postcode=row.site_postcode,
            job_id=row.job_id,
            appointment_id=row.id,
            priority=row.priority,
        )
        for row in db.execute(stmt.order_by(Appointment.starts_at)).scalars()
    ]


def _diary_around(
    db: Session,
    business_id: int,
    crew_member_id: int,
    moment: datetime,
    exclude_appointment_id: int | None = None,
) -> list[rules.Booking]:
    """The diary for the day of `moment` and the days either side, for the rest rule."""
    day = moment.date()
    return _diary(
        db,
        business_id,
        crew_member_id,
        start_of_day(day - timedelta(days=1)),
        end_of_day(day + timedelta(days=1)),
        exclude_appointment_id,
    )


def _split(violations: list[rules.Violation]) -> tuple[list[str], list[str]]:
    problems = [violation.message for violation in violations if violation.blocking]
    warnings = [violation.message for violation in violations if not violation.blocking]
    return problems, warnings


# --- reading -------------------------------------------------------------------

def get_appointment(db: Session, business_id: int, appointment_id: int) -> Appointment:
    appointment = db.execute(
        select(Appointment).where(
            Appointment.business_id == business_id, Appointment.id == appointment_id
        )
    ).scalar_one_or_none()
    if appointment is None:
        raise not_found("appointment", appointment_id)
    return appointment


def list_appointments(
    db: Session,
    business_id: int,
    start: datetime,
    end: datetime,
    crew_member_id: int | None = None,
    job_id: int | None = None,
    include_cancelled: bool = False,
) -> list[Appointment]:
    stmt = select(Appointment).where(
        Appointment.business_id == business_id,
        Appointment.starts_at < end,
        Appointment.ends_at > start,
    )
    if crew_member_id is not None:
        stmt = stmt.where(Appointment.crew_member_id == crew_member_id)
    if job_id is not None:
        stmt = stmt.where(Appointment.job_id == job_id)
    if not include_cancelled:
        stmt = stmt.where(Appointment.status != "cancelled")
    return list(db.execute(stmt.order_by(Appointment.starts_at)).scalars().all())


def appointments_for_job(db: Session, business_id: int, job_id: int) -> list[Appointment]:
    stmt = (
        select(Appointment)
        .where(Appointment.business_id == business_id, Appointment.job_id == job_id)
        .order_by(Appointment.starts_at)
    )
    return list(db.execute(stmt).scalars().all())


# --- checking and suggesting ---------------------------------------------------

def check(
    db: Session,
    business_id: int,
    job_id: int,
    crew_member_id: int,
    starts_at: datetime,
    duration_minutes: int | None = None,
) -> tuple[list[str], list[str]]:
    """Run the rules for a proposed visit without booking it."""
    job = jobs_service.get_job(db, business_id, job_id)
    member = crews_service.get_member(db, business_id, crew_member_id)
    business = accounts_service.get_business(db, business_id)
    violations = rules.check_assignment(
        _profile(db, business_id, member),
        _requirement(job, business.region, duration_minutes),
        starts_at,
        _diary_around(db, business_id, member.id, starts_at),
        utcnow(),
    )
    return _split(violations)


def suggest_slots(
    db: Session,
    business_id: int,
    job_id: int,
    start_day: date | None = None,
    days: int = 5,
    crew_member_id: int | None = None,
    limit: int = 10,
) -> list[rules.SlotSuggestion]:
    """Ranked free slots for a job across the crew who are qualified for it."""
    job = jobs_service.get_job(db, business_id, job_id)
    business = accounts_service.get_business(db, business_id)
    requirement = _requirement(job, business.region)
    first_day = start_day or today()

    if crew_member_id is not None:
        members = [crews_service.get_member(db, business_id, crew_member_id)]
    else:
        members = crews_service.list_members(db, business_id)
    profiles = [_profile(db, business_id, member) for member in members]
    profiles = rules.qualified_crew(profiles, requirement, first_day)

    window_start = start_of_day(first_day - timedelta(days=1))
    window_end = end_of_day(first_day + timedelta(days=days))
    diaries = {
        profile.crew_member_id: _diary(
            db, business_id, profile.crew_member_id, window_start, window_end
        )
        for profile in profiles
    }
    return rules.find_slots(profiles, requirement, diaries, first_day, days, utcnow(), limit=limit)


# --- booking -------------------------------------------------------------------

def assign(
    db: Session,
    business_id: int,
    job_id: int,
    crew_member_id: int,
    starts_at: datetime,
    duration_minutes: int | None = None,
    notes: str | None = None,
    earliest: datetime | None = None,
    latest: datetime | None = None,
    actor_id: int | None = None,
) -> tuple[Appointment, list[str]]:
    """Book a crew member onto a job. Returns the appointment and any warnings."""
    job = jobs_service.get_job(db, business_id, job_id)
    if job.status in ("cancelled", "invoiced", "paid"):
        raise Conflict(f"a job that is {job.status} cannot be scheduled")
    member = crews_service.get_member(db, business_id, crew_member_id)
    if not member.is_active:
        raise ValidationFailed(f"{member.name} is no longer active")
    business = accounts_service.get_business(db, business_id)

    profile = _profile(db, business_id, member)
    requirement = _requirement(job, business.region, duration_minutes, earliest, latest)
    diary = _diary_around(db, business_id, member.id, starts_at)
    violations = rules.check_assignment(profile, requirement, starts_at, diary, utcnow())
    problems, warnings = _split(violations)
    if problems:
        raise ValidationFailed("this visit cannot be booked", problems=problems)

    window = rules.window_from(starts_at, requirement.duration_minutes)
    previous, _ = rules.neighbours(diary, window)
    appointment = Appointment(
        business_id=business_id,
        job_id=job.id,
        crew_member_id=member.id,
        starts_at=window.start,
        ends_at=window.end,
        status="booked",
        site_postcode=job.site_postcode,
        travel_minutes=rules.travel_before(profile, requirement, window, previous),
        priority=job.priority,
        notes=notes,
    )
    db.add(appointment)
    job.status = "scheduled"
    if job.scheduled_start is None or window.start < job.scheduled_start:
        job.scheduled_start = window.start
    db.flush()
    audit_service.record(
        db, business_id, actor_id, "appointment.booked", "appointment", appointment.id,
        {"job_id": job.id, "crew_member_id": member.id},
    )

    customer = customers_service.get_customer(db, business_id, job.customer_id)
    texts = []
    if member.phone:
        address = job.site_address or job.site_postcode or "address on the job sheet"
        texts.append(
            (member.phone, templates.crew_assigned_sms(job.reference, job.title, window.start, address))
        )
    if customer.can_receive_sms:
        texts.append(
            (customer.phone, templates.customer_booked_sms(business.name, window.start, member.name))
        )
    for number, body in texts:
        sms.send_sms(number, body)

    db.commit()
    return appointment, warnings


def reschedule(
    db: Session,
    business_id: int,
    appointment_id: int,
    starts_at: datetime,
    crew_member_id: int | None = None,
    duration_minutes: int | None = None,
    actor_id: int | None = None,
) -> tuple[Appointment, list[str]]:
    """Move a booked visit to a new time, and optionally to another crew member."""
    appointment = get_appointment(db, business_id, appointment_id)
    if appointment.status != "booked":
        raise Conflict(f"a visit that is {appointment.status} cannot be moved")
    job = jobs_service.get_job(db, business_id, appointment.job_id)
    member = crews_service.get_member(
        db, business_id, crew_member_id or appointment.crew_member_id
    )
    business = accounts_service.get_business(db, business_id)

    current_minutes = int((appointment.ends_at - appointment.starts_at).total_seconds() // 60)
    profile = _profile(db, business_id, member)
    requirement = _requirement(job, business.region, duration_minutes or current_minutes)
    diary = _diary_around(
        db, business_id, member.id, starts_at, exclude_appointment_id=appointment.id
    )
    violations = rules.check_assignment(profile, requirement, starts_at, diary, utcnow())
    problems, warnings = _split(violations)
    if problems:
        raise ValidationFailed("this visit cannot be moved there", problems=problems)

    window = rules.window_from(starts_at, requirement.duration_minutes)
    previous, _ = rules.neighbours(diary, window)
    previous_member_id = appointment.crew_member_id
    appointment.crew_member_id = member.id
    appointment.starts_at = window.start
    appointment.ends_at = window.end
    appointment.travel_minutes = rules.travel_before(profile, requirement, window, previous)
    job.scheduled_start = window.start
    audit_service.record(
        db, business_id, actor_id, "appointment.moved", "appointment", appointment.id,
        {"starts_at": window.start.isoformat(), "crew_member_id": member.id},
    )

    customer = customers_service.get_customer(db, business_id, job.customer_id)
    texts = []
    if customer.can_receive_sms:
        texts.append((customer.phone, templates.customer_rescheduled_sms(business.name, window.start)))
    if member.phone:
        if member.id == previous_member_id:
            body = templates.crew_rescheduled_sms(job.reference, window.start)
        else:
            address = job.site_address or job.site_postcode or "address on the job sheet"
            body = templates.crew_assigned_sms(job.reference, job.title, window.start, address)
        texts.append((member.phone, body))
    for number, body in texts:
        sms.send_sms(number, body)

    db.commit()
    return appointment, warnings


def cancel_appointment(
    db: Session,
    business_id: int,
    appointment_id: int,
    reason: str,
    actor_id: int | None = None,
) -> Appointment:
    appointment = get_appointment(db, business_id, appointment_id)
    if appointment.status not in ACTIVE_STATUSES:
        raise Conflict(f"a visit that is {appointment.status} cannot be cancelled")
    job = jobs_service.get_job(db, business_id, appointment.job_id)
    member = crews_service.get_member(db, business_id, appointment.crew_member_id)
    business = accounts_service.get_business(db, business_id)

    appointment.status = "cancelled"
    appointment.cancelled_at = utcnow()
    appointment.cancel_reason = reason.strip()
    db.flush()

    remaining = [
        other
        for other in appointments_for_job(db, business_id, job.id)
        if other.status in ACTIVE_STATUSES
    ]
    if not remaining and job.status == "scheduled":
        job.status = "open"
        job.scheduled_start = None
    elif remaining:
        job.scheduled_start = min(other.starts_at for other in remaining)
    audit_service.record(
        db, business_id, actor_id, "appointment.cancelled", "appointment", appointment.id,
        {"reason": appointment.cancel_reason},
    )

    customer = customers_service.get_customer(db, business_id, job.customer_id)
    texts = []
    if customer.can_receive_sms:
        texts.append(
            (customer.phone, templates.customer_cancelled_sms(business.name, appointment.starts_at))
        )
    if member.phone:
        texts.append(
            (member.phone, templates.crew_cancelled_sms(job.reference, appointment.starts_at))
        )
    for number, body in texts:
        sms.send_sms(number, body)

    db.commit()
    return appointment


def start_appointment(
    db: Session, business_id: int, appointment_id: int, actor_id: int | None = None
) -> Appointment:
    """The crew member has arrived and started work."""
    appointment = get_appointment(db, business_id, appointment_id)
    if appointment.status != "booked":
        raise Conflict(f"a visit that is {appointment.status} cannot be started")
    job = jobs_service.get_job(db, business_id, appointment.job_id)
    now = utcnow()
    appointment.status = "in_progress"
    appointment.started_at = now
    job.status = "in_progress"
    if job.started_at is None:
        job.started_at = now
    audit_service.record(
        db, business_id, actor_id, "appointment.started", "appointment", appointment.id
    )
    db.commit()
    return appointment


def finish_appointment(
    db: Session,
    business_id: int,
    appointment_id: int,
    notes: str | None = None,
    actor_id: int | None = None,
) -> Appointment:
    """The crew member has finished the visit. The job is done when no visits remain."""
    appointment = get_appointment(db, business_id, appointment_id)
    if appointment.status not in ACTIVE_STATUSES:
        raise Conflict(f"a visit that is {appointment.status} cannot be finished")
    job = jobs_service.get_job(db, business_id, appointment.job_id)
    now = utcnow()
    appointment.status = "finished"
    appointment.finished_at = now
    if appointment.started_at is None:
        appointment.started_at = now
    if notes:
        appointment.notes = f"{appointment.notes}\n{notes}" if appointment.notes else notes
    db.flush()

    remaining = [
        other
        for other in appointments_for_job(db, business_id, job.id)
        if other.status in ACTIVE_STATUSES
    ]
    if not remaining:
        job.status = "complete"
        job.completed_at = now
        if job.started_at is None:
            job.started_at = appointment.started_at
    audit_service.record(
        db, business_id, actor_id, "appointment.finished", "appointment", appointment.id
    )
    db.commit()
    return appointment


# --- views ---------------------------------------------------------------------

def day_board(db: Session, business_id: int, day: date) -> dict:
    """Every active crew member's diary for a day, with load and travel."""
    business = accounts_service.get_business(db, business_id)
    start, end = start_of_day(day), end_of_day(day)
    crew = []
    for member in crews_service.list_members(db, business_id):
        profile = _profile(db, business_id, member)
        diary = _diary(db, business_id, member.id, start, end)
        crew.append(
            {
                "crew_member_id": member.id,
                "crew_name": member.name,
                "on_leave": profile.on_leave(day),
                "utilisation": rules.day_utilisation(profile, diary, day),
                "route_minutes": rules.route_minutes(profile, diary, day),
                "appointments": list_appointments(
                    db, business_id, start, end, crew_member_id=member.id
                ),
            }
        )
    return {"day": day, "holiday": rules.holiday_name(business.region, day), "crew": crew}


def certificates_expiring(db: Session, business_id: int, within_days: int = 30) -> list[dict]:
    """Regulated certificates held by the crew that lapse soon."""
    warnings = []
    for member in crews_service.list_members(db, business_id):
        grants = [
            rules.SkillGrant(skill.skill, skill.level, skill.certified_until)
            for skill in member.skills
        ]
        for grant in rules.expiring_certificates(grants, today(), within_days):
            definition = rules.SKILL_CATALOGUE.get(grant.skill)
            warnings.append(
                {
                    "crew_member_id": member.id,
                    "crew_name": member.name,
                    "skill": grant.skill,
                    "certificate": definition.certificate if definition else None,
                    "certified_until": grant.certified_until,
                }
            )
    return sorted(warnings, key=lambda item: item["certified_until"])


def holidays(db: Session, business_id: int, year: int) -> list[dict]:
    business = accounts_service.get_business(db, business_id)
    days = rules.holidays_for(business.region, year)
    return [{"day": day, "name": name} for day, name in sorted(days.items())]
