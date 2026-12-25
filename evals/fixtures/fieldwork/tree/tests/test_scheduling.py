from datetime import timedelta

import pytest

from app.core.errors import Conflict, ValidationFailed
from app.crews import service as crews_service
from app.crews.schemas import TimeOffCreate
from app.jobs import service as jobs_service
from app.scheduling import service as scheduling_service
from tests.helpers import make_customer, make_job, make_member, working_day, working_time


@pytest.fixture()
def boiler_job(db, business_id):
    customer = make_customer(db, business_id, phone="07700 900555")
    return make_job(db, business_id, customer.id, required_skills=["gas.boiler"])


def test_assign_books_the_visit_and_texts_crew_and_customer(db, business_id, boiler_job, outbound):
    member = make_member(db, business_id)
    start = working_time(10)

    appointment, warnings = scheduling_service.assign(db, business_id, boiler_job.id, member.id, start)

    assert warnings == []
    assert appointment.status == "booked"
    assert appointment.ends_at == start + timedelta(minutes=60)
    assert appointment.site_postcode == "M20 2WH"
    job = jobs_service.get_job(db, business_id, boiler_job.id)
    assert job.scheduled_start == start

    numbers = [call.json["to"] for call in outbound.texts]
    assert numbers == ["+447700900101", "+447700900555"]
    assert "J-000001" in outbound.texts[0].json["body"]


def test_assign_rejects_crew_without_the_skill(db, business_id, boiler_job):
    plumber = make_member(db, business_id, name="Kasia Nowak", skills=(("plumbing.general", 2),))
    with pytest.raises(ValidationFailed) as error:
        scheduling_service.assign(db, business_id, boiler_job.id, plumber.id, working_time(10))
    assert "not qualified for gas boilers" in error.value.details["problems"][0]


def test_assign_rejects_double_booking(db, business_id, boiler_job):
    member = make_member(db, business_id)
    customer = make_customer(db, business_id, name="Second Customer")
    second = make_job(db, business_id, customer.id)
    scheduling_service.assign(db, business_id, boiler_job.id, member.id, working_time(10))

    with pytest.raises(ValidationFailed):
        scheduling_service.assign(db, business_id, second.id, member.id, working_time(10, 30))


def test_check_reports_time_off_without_booking(db, business_id, boiler_job):
    member = make_member(db, business_id)
    day = working_day()
    crews_service.add_time_off(
        db, business_id, member.id, TimeOffCreate(starts_on=day, ends_on=day, reason="Training")
    )

    problems, _ = scheduling_service.check(db, business_id, boiler_job.id, member.id, working_time(10))
    assert any("on leave" in problem for problem in problems)
    assert scheduling_service.appointments_for_job(db, business_id, boiler_job.id) == []


def test_reschedule_moves_the_visit(db, business_id, boiler_job, outbound):
    member = make_member(db, business_id)
    appointment, _ = scheduling_service.assign(db, business_id, boiler_job.id, member.id, working_time(10))
    outbound.calls.clear()

    moved, _ = scheduling_service.reschedule(db, business_id, appointment.id, working_time(14))
    assert moved.starts_at == working_time(14)
    assert moved.ends_at == working_time(15)
    assert len(outbound.texts) == 2
    assert "has moved to" in outbound.texts[0].json["body"]


def test_cancelling_the_only_visit_frees_the_slot(db, business_id, boiler_job):
    member = make_member(db, business_id)
    appointment, _ = scheduling_service.assign(db, business_id, boiler_job.id, member.id, working_time(10))

    cancelled = scheduling_service.cancel_appointment(db, business_id, appointment.id, "Customer away")
    assert cancelled.status == "cancelled"
    job = jobs_service.get_job(db, business_id, boiler_job.id)
    assert job.scheduled_start is None

    problems, _ = scheduling_service.check(db, business_id, boiler_job.id, member.id, working_time(10))
    assert problems == []


def test_start_and_finish_a_visit(db, business_id, boiler_job):
    member = make_member(db, business_id)
    appointment, _ = scheduling_service.assign(db, business_id, boiler_job.id, member.id, working_time(10))

    started = scheduling_service.start_appointment(db, business_id, appointment.id)
    assert started.status == "in_progress"
    finished = scheduling_service.finish_appointment(db, business_id, appointment.id, notes="Flue checked")
    assert finished.status == "finished"
    assert finished.notes == "Flue checked"

    job = jobs_service.get_job(db, business_id, boiler_job.id)
    assert job.completed_at is not None

    with pytest.raises(Conflict):
        scheduling_service.finish_appointment(db, business_id, appointment.id)


def test_suggested_slots_only_offer_qualified_crew(db, business_id, boiler_job):
    gas = make_member(db, business_id, name="Rob Aldous")
    make_member(db, business_id, name="Kasia Nowak", skills=(("plumbing.general", 2),))

    slots = scheduling_service.suggest_slots(db, business_id, boiler_job.id, start_day=working_day(), days=2)
    assert slots
    assert {slot.crew_member_id for slot in slots} == {gas.id}


def test_day_board_shows_load_per_crew_member(client, db, business_id, boiler_job):
    member = make_member(db, business_id)
    scheduling_service.assign(db, business_id, boiler_job.id, member.id, working_time(10))

    response = client.get("/api/schedule/board", params={"day": working_day().isoformat()})
    assert response.status_code == 200
    crew = response.json()["crew"]
    assert len(crew) == 1
    assert crew[0]["utilisation"] == 0.125
    assert len(crew[0]["appointments"]) == 1


def test_assign_endpoint_returns_problems(client, db, business_id, boiler_job):
    member = make_member(db, business_id)
    saturday = working_day()
    while saturday.weekday() != 5:
        saturday += timedelta(days=1)

    response = client.post(
        "/api/schedule/appointments",
        json={
            "job_id": boiler_job.id,
            "crew_member_id": member.id,
            "starts_at": f"{saturday.isoformat()}T10:00:00",
        },
    )
    assert response.status_code == 422
    problems = response.json()["error"]["details"]["problems"]
    assert any("does not work on Saturdays" in problem for problem in problems)
