from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field


class AppointmentCreate(BaseModel):
    job_id: int
    crew_member_id: int
    starts_at: datetime
    duration_minutes: int | None = Field(default=None, ge=15, le=720)
    notes: str | None = None
    earliest: datetime | None = None
    latest: datetime | None = None


class RescheduleRequest(BaseModel):
    starts_at: datetime
    crew_member_id: int | None = None
    duration_minutes: int | None = Field(default=None, ge=15, le=720)


class CancelAppointmentRequest(BaseModel):
    reason: str = Field(min_length=2, max_length=255)


class FinishRequest(BaseModel):
    notes: str | None = None


class AppointmentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    job_id: int
    crew_member_id: int
    starts_at: datetime
    ends_at: datetime
    status: str
    site_postcode: str | None
    travel_minutes: int
    priority: str
    notes: str | None
    started_at: datetime | None
    finished_at: datetime | None
    cancelled_at: datetime | None
    cancel_reason: str | None


class AssignmentResult(BaseModel):
    appointment: AppointmentRead
    warnings: list[str]


class SlotRead(BaseModel):
    crew_member_id: int
    crew_name: str
    start: datetime
    end: datetime
    travel_minutes: int
    score: float
    warnings: list[str]


class CheckRequest(BaseModel):
    job_id: int
    crew_member_id: int
    starts_at: datetime
    duration_minutes: int | None = Field(default=None, ge=15, le=720)


class CheckResult(BaseModel):
    allowed: bool
    problems: list[str]
    warnings: list[str]


class CrewDay(BaseModel):
    crew_member_id: int
    crew_name: str
    on_leave: bool
    utilisation: float
    route_minutes: int
    appointments: list[AppointmentRead]


class DayBoard(BaseModel):
    day: date
    holiday: str | None
    crew: list[CrewDay]


class CertificateWarning(BaseModel):
    crew_member_id: int
    crew_name: str
    skill: str
    certificate: str | None
    certified_until: date


class HolidayRead(BaseModel):
    day: date
    name: str
