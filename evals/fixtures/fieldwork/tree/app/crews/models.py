from datetime import date

from sqlalchemy import Boolean, Date, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base, TimestampMixin


class CrewMember(Base, TimestampMixin):
    """Someone who can be sent to a job: an engineer, electrician or apprentice."""

    __tablename__ = "crew_members"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    name: Mapped[str] = mapped_column(String(120))
    phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    home_postcode: Mapped[str | None] = mapped_column(String(12), nullable=True)
    is_apprentice: Mapped[bool] = mapped_column(Boolean, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # Working pattern: ISO weekdays as "0,1,2,3,4" (Monday is 0), times as "HH:MM".
    working_days: Mapped[str] = mapped_column(String(20), default="0,1,2,3,4")
    day_start: Mapped[str] = mapped_column(String(5), default="08:00")
    day_end: Mapped[str] = mapped_column(String(5), default="17:00")
    lunch_minutes: Mapped[int] = mapped_column(Integer, default=30)
    max_daily_minutes: Mapped[int] = mapped_column(Integer, default=480)
    takes_emergency_calls: Mapped[bool] = mapped_column(Boolean, default=False)

    skills: Mapped[list["CrewSkill"]] = relationship(
        back_populates="member", cascade="all, delete-orphan", order_by="CrewSkill.skill"
    )


class CrewSkill(Base):
    __tablename__ = "crew_skills"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    crew_member_id: Mapped[int] = mapped_column(ForeignKey("crew_members.id"), index=True)
    skill: Mapped[str] = mapped_column(String(60))
    level: Mapped[int] = mapped_column(Integer, default=1)
    certified_until: Mapped[date | None] = mapped_column(Date, nullable=True)

    member: Mapped[CrewMember] = relationship(back_populates="skills")


class TimeOff(Base):
    __tablename__ = "crew_time_off"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id"), index=True)
    crew_member_id: Mapped[int] = mapped_column(ForeignKey("crew_members.id"), index=True)
    starts_on: Mapped[date] = mapped_column(Date)
    ends_on: Mapped[date] = mapped_column(Date)
    reason: Mapped[str | None] = mapped_column(String(120), nullable=True)
