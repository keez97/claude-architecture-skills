from datetime import timedelta

import pytest

from app.core.clock import today
from app.core.errors import Conflict
from app.crews import service as crews_service
from app.crews.schemas import CrewMemberUpdate, SkillIn, TimeOffCreate
from tests.helpers import make_member


def test_create_member_with_skills(db, business_id):
    member = make_member(db, business_id, skills=(("Gas.Boiler", 3), ("unvented", 2)))
    assert [skill.skill for skill in member.skills] == ["gas.boiler", "unvented"]
    assert member.working_days == "0,1,2,3,4"


def test_set_skills_replaces_the_list(db, business_id):
    member = make_member(db, business_id)
    updated = crews_service.set_skills(
        db, business_id, member.id, [SkillIn(skill="drainage", level=2)]
    )
    assert [(skill.skill, skill.level) for skill in updated.skills] == [("drainage", 2)]


def test_members_with_skill_respects_level(db, business_id):
    senior = make_member(db, business_id, name="Rob Aldous", skills=(("gas.boiler", 3),))
    make_member(db, business_id, name="Jay Patel", skills=(("gas.boiler", 1),))

    found = crews_service.members_with_skill(db, business_id, "gas.boiler", min_level=2)
    assert [member.id for member in found] == [senior.id]


def test_overlapping_time_off_is_rejected(db, business_id):
    member = make_member(db, business_id)
    start = today() + timedelta(days=10)
    crews_service.add_time_off(
        db, business_id, member.id, TimeOffCreate(starts_on=start, ends_on=start + timedelta(days=4))
    )
    with pytest.raises(Conflict):
        crews_service.add_time_off(
            db,
            business_id,
            member.id,
            TimeOffCreate(starts_on=start + timedelta(days=2), ends_on=start + timedelta(days=6)),
        )


def test_update_member_working_pattern(db, business_id):
    member = make_member(db, business_id)
    updated = crews_service.update_member(
        db, business_id, member.id, CrewMemberUpdate(working_days=[1, 2, 3], day_start="09:00")
    )
    assert updated.working_days == "1,2,3"
    assert updated.day_start == "09:00"
