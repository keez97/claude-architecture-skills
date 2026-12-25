from datetime import date, datetime, time, timedelta

from app.scheduling import rules

NOW = datetime(2025, 3, 3, 7, 0)  # a Monday
TUESDAY = date(2025, 3, 4)


def profile(**overrides) -> rules.CrewProfile:
    values = {
        "crew_member_id": 1,
        "name": "Rob Aldous",
        "skills": (rules.SkillGrant("gas.boiler", 3, date(2026, 1, 1)),),
        "home_postcode": "M21 9AB",
    }
    values.update(overrides)
    return rules.CrewProfile(**values)


def requirement(**overrides) -> rules.JobRequirement:
    values = {
        "job_id": 10,
        "duration_minutes": 60,
        "postcode": "M20 2WH",
        "required_skills": {"gas.boiler": 1},
    }
    values.update(overrides)
    return rules.JobRequirement(**values)


def booking(start_hour: int, minutes: int = 60, postcode: str = "M20 2WH", day: date = TUESDAY):
    start = datetime.combine(day, time(start_hour, 0))
    return rules.Booking(window=rules.window_from(start, minutes), postcode=postcode)


def codes(violations) -> list[str]:
    return [violation.code for violation in violations]


def test_easter_and_bank_holidays_england():
    days = rules.holidays_for("england-wales", 2025)
    assert days[date(2025, 4, 18)] == "Good Friday"
    assert days[date(2025, 4, 21)] == "Easter Monday"
    assert days[date(2025, 5, 5)] == "Early May bank holiday"
    assert days[date(2025, 8, 25)] == "Summer bank holiday"


def test_christmas_on_a_weekend_moves_to_weekdays():
    days = rules.holidays_for("england-wales", 2021)
    assert days[date(2021, 12, 27)] == "Christmas Day"
    assert days[date(2021, 12, 28)] == "Boxing Day"


def test_scotland_has_its_own_days():
    days = rules.holidays_for("scotland", 2025)
    assert days[date(2025, 1, 2)] == "2nd January"
    assert days[date(2025, 8, 4)] == "Summer bank holiday"
    assert days[date(2025, 12, 1)] == "St Andrew's Day"
    assert date(2025, 4, 21) not in days


def test_northern_ireland_and_ireland():
    assert rules.holiday_name("northern-ireland", date(2025, 7, 14)) == "Battle of the Boyne"
    assert rules.holiday_name("ireland", date(2025, 2, 3)) == "St Brigid's Day"
    assert rules.holiday_name("ireland", date(2025, 10, 27)) == "October holiday"


def test_travel_time_bands():
    assert rules.travel_minutes("M20 2WH", "M20 6RQ") == 10
    assert rules.travel_minutes("M20 2WH", "M14 6LT") == 35
    assert rules.travel_minutes("M20 2WH", "SK4 4NT") == 40
    assert rules.travel_minutes("M20 2WH", "LS6 2AB") == 75
    assert rules.travel_minutes("M20 2WH", None) == rules.UNKNOWN_TRAVEL_MINUTES


def test_travel_allows_for_peak_time_and_city_centre_parking():
    off_peak = rules.travel_minutes("M20 2WH", "M1 1AE", datetime(2025, 3, 4, 11, 0))
    peak = rules.travel_minutes("M20 2WH", "M1 1AE", datetime(2025, 3, 4, 8, 0))
    assert off_peak == 55
    assert peak == 70


def test_regulated_skill_lapses_with_its_certificate():
    grants = [rules.SkillGrant("gas.boiler", 2, date(2025, 3, 1))]
    assert rules.effective_skills(grants, date(2025, 2, 28)) == {
        "gas.boiler": 2,
        "heating.general": 2,
        "plumbing.general": 2,
    }
    assert rules.effective_skills(grants, date(2025, 3, 2)) == {}


def test_requirements_parse_levels():
    assert rules.parse_requirements(["Gas.Boiler:2", "unvented", "gas.boiler"]) == {
        "gas.boiler": 2,
        "unvented": 1,
    }


def test_a_free_slot_in_working_hours_passes():
    start = datetime.combine(TUESDAY, time(10, 0))
    assert rules.check_assignment(profile(), requirement(), start, [], NOW) == []


def test_overlap_with_the_diary_is_blocked():
    start = datetime.combine(TUESDAY, time(10, 30))
    violations = rules.check_assignment(profile(), requirement(), start, [booking(10)], NOW)
    assert codes(violations) == ["diary.overlap"]


def test_travel_from_the_previous_visit_is_enforced():
    start = datetime.combine(TUESDAY, time(11, 15))
    violations = rules.check_assignment(
        profile(), requirement(postcode="SK4 4NT"), start, [booking(10)], NOW
    )
    assert codes(violations) == ["travel.before"]

    later = datetime.combine(TUESDAY, time(11, 45))
    assert rules.check_assignment(profile(), requirement(postcode="SK4 4NT"), later, [booking(10)], NOW) == []


def test_weekends_holidays_and_leave_are_blocked():
    saturday = datetime(2025, 3, 8, 10, 0)
    assert "day.not_worked" in codes(
        rules.check_assignment(profile(), requirement(), saturday, [], NOW)
    )

    good_friday = datetime(2025, 4, 18, 10, 0)
    assert "day.holiday" in codes(
        rules.check_assignment(profile(), requirement(), good_friday, [], NOW)
    )

    on_leave = profile(time_off=((TUESDAY, TUESDAY + timedelta(days=2)),))
    start = datetime.combine(TUESDAY, time(10, 0))
    assert "day.leave" in codes(rules.check_assignment(on_leave, requirement(), start, [], NOW))


def test_visits_must_fit_inside_the_shift():
    late = datetime.combine(TUESDAY, time(16, 30))
    assert codes(rules.check_assignment(profile(), requirement(), late, [], NOW)) == ["hours.late"]

    urgent = requirement(priority="urgent")
    assert rules.check_assignment(profile(), urgent, late, [], NOW) == []


def test_emergency_cover_extends_the_day():
    evening = datetime.combine(TUESDAY, time(19, 0))
    emergency = requirement(priority="emergency")

    assert "hours.late" in codes(rules.check_assignment(profile(), emergency, evening, [], NOW))

    on_call = profile(pattern=rules.WorkingPattern(takes_emergency_calls=True))
    assert rules.check_assignment(on_call, emergency, evening, [], NOW) == []


def test_missing_and_lapsed_skills_are_reported():
    start = datetime.combine(TUESDAY, time(10, 0))
    plumber = profile(skills=(rules.SkillGrant("plumbing.general", 2),))
    violations = rules.check_assignment(plumber, requirement(), start, [], NOW)
    assert codes(violations) == ["skill.missing.gas.boiler"]

    lapsed = profile(skills=(rules.SkillGrant("gas.boiler", 3, date(2025, 1, 1)),))
    violations = rules.check_assignment(lapsed, requirement(), start, [], NOW)
    assert "certificate is out of date" in violations[0].message


def test_apprentices_cannot_attend_regulated_work_alone():
    start = datetime.combine(TUESDAY, time(10, 0))
    apprentice = profile(is_apprentice=True)
    violations = rules.check_assignment(apprentice, requirement(), start, [], NOW)
    assert codes(violations) == ["skill.apprentice"]


def test_daily_limit_counts_existing_bookings():
    start = datetime.combine(TUESDAY, time(15, 0))
    part_time = profile(pattern=rules.WorkingPattern(max_daily_minutes=240))
    diary = [booking(8, 120), booking(11, 90)]
    violations = rules.check_assignment(part_time, requirement(), start, diary, NOW)
    assert codes(violations) == ["load.daily"]


def test_rest_between_days_is_enforced():
    on_call = profile(pattern=rules.WorkingPattern(takes_emergency_calls=True))
    late_finish = rules.Booking(
        window=rules.TimeWindow(datetime(2025, 3, 3, 20, 0), datetime(2025, 3, 3, 22, 0)),
        postcode="M20 2WH",
    )
    early = datetime.combine(TUESDAY, time(8, 0))
    violations = rules.check_assignment(on_call, requirement(), early, [late_finish], NOW)
    assert codes(violations) == ["rest.before"]


def test_customer_window_and_preferences():
    start = datetime.combine(TUESDAY, time(9, 0))
    not_before = requirement(earliest=datetime.combine(TUESDAY, time(12, 0)))
    assert codes(rules.check_assignment(profile(), not_before, start, [], NOW)) == ["customer.earliest"]

    afternoons = requirement(preferred_windows=((time(13, 0), time(17, 0)),))
    violations = rules.check_assignment(profile(), afternoons, start, [], NOW)
    assert codes(violations) == ["customer.preferred"]
    assert rules.blocking(violations) == []


def test_losing_the_lunch_break_is_a_warning():
    start = datetime.combine(TUESDAY, time(12, 0))
    diary = [booking(10, 105), booking(13, 120)]
    visit = requirement(duration_minutes=45)
    violations = rules.check_assignment(profile(), visit, start, diary, NOW)
    assert codes(violations) == ["hours.lunch"]
    assert not violations[0].blocking


def test_find_slots_ranks_the_nearest_crew_first():
    near = profile(crew_member_id=1, name="Rob Aldous")
    far = profile(crew_member_id=2, name="Kasia Nowak", home_postcode="LS6 2AB")
    diaries = {1: [booking(9)], 2: [booking(9, postcode="LS6 2AB")]}

    slots = rules.find_slots([far, near], requirement(), diaries, TUESDAY, 1, NOW, limit=4)
    assert slots
    assert slots[0].crew_member_id == 1
    assert slots == sorted(slots, key=lambda slot: (-slot.score, slot.start, slot.crew_member_id))
    assert all(slot.start.date() == TUESDAY for slot in slots)


def test_utilisation_and_route():
    diary = [booking(9, 120), booking(13, 120, postcode="SK4 4NT")]
    assert rules.day_utilisation(profile(), diary, TUESDAY) == 0.5
    assert rules.route_minutes(profile(), diary, TUESDAY) == 40
