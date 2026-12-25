import re
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def _check_time(value: str | None) -> str | None:
    if value is not None and not _TIME.match(value):
        raise ValueError("time must be HH:MM")
    return value


def _check_days(value: list[int] | None) -> list[int] | None:
    if value is None:
        return None
    if not value or any(day < 0 or day > 6 for day in value):
        raise ValueError("working_days must be weekdays 0 (Monday) to 6 (Sunday)")
    return sorted(set(value))


class SkillIn(BaseModel):
    skill: str = Field(min_length=2, max_length=60)
    level: int = Field(default=1, ge=1, le=3)
    certified_until: date | None = None


class SkillRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    skill: str
    level: int
    certified_until: date | None


class CrewMemberCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    phone: str | None = None
    home_postcode: str | None = None
    user_id: int | None = None
    is_apprentice: bool = False
    working_days: list[int] = [0, 1, 2, 3, 4]
    day_start: str = "08:00"
    day_end: str = "17:00"
    lunch_minutes: int = Field(default=30, ge=0, le=120)
    max_daily_minutes: int = Field(default=480, ge=60, le=720)
    takes_emergency_calls: bool = False
    skills: list[SkillIn] = []

    _start = field_validator("day_start")(_check_time)
    _end = field_validator("day_end")(_check_time)
    _days = field_validator("working_days")(_check_days)

    @model_validator(mode="after")
    def start_before_end(self):
        if self.day_start >= self.day_end:
            raise ValueError("day_start must be before day_end")
        return self


class CrewMemberUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    phone: str | None = None
    home_postcode: str | None = None
    user_id: int | None = None
    is_apprentice: bool | None = None
    is_active: bool | None = None
    working_days: list[int] | None = None
    day_start: str | None = None
    day_end: str | None = None
    lunch_minutes: int | None = Field(default=None, ge=0, le=120)
    max_daily_minutes: int | None = Field(default=None, ge=60, le=720)
    takes_emergency_calls: bool | None = None

    _start = field_validator("day_start")(_check_time)
    _end = field_validator("day_end")(_check_time)
    _days = field_validator("working_days")(_check_days)


class CrewMemberRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    phone: str | None
    home_postcode: str | None
    user_id: int | None
    is_apprentice: bool
    is_active: bool
    working_days: list[int]
    day_start: str
    day_end: str
    lunch_minutes: int
    max_daily_minutes: int
    takes_emergency_calls: bool
    skills: list[SkillRead]
    created_at: datetime

    @field_validator("working_days", mode="before")
    @classmethod
    def split_days(cls, value):
        if isinstance(value, str):
            return [int(part) for part in value.split(",") if part != ""]
        return value


class TimeOffCreate(BaseModel):
    starts_on: date
    ends_on: date
    reason: str | None = Field(default=None, max_length=120)

    @model_validator(mode="after")
    def ordered(self):
        if self.ends_on < self.starts_on:
            raise ValueError("ends_on must not be before starts_on")
        return self


class TimeOffRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    crew_member_id: int
    starts_on: date
    ends_on: date
    reason: str | None
