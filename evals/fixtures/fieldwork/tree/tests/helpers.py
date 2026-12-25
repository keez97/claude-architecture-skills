"""Builders for the records most tests need."""

from datetime import date, datetime, time, timedelta

from app.core.clock import today
from app.crews import service as crews_service
from app.crews.schemas import CrewMemberCreate, SkillIn
from app.customers import service as customers_service
from app.customers.schemas import CustomerCreate
from app.invoicing import service as invoicing_service
from app.jobs import service as jobs_service
from app.jobs.schemas import JobCreate, LineItemIn
from app.scheduling import rules


def make_customer(db, business_id, name="Asha Verma", email=None, phone="0161 496 0101", **extra):
    payload = CustomerCreate(
        name=name,
        email=email,
        phone=phone,
        address_line1=extra.pop("address_line1", "14 Clyde Road"),
        city=extra.pop("city", "Manchester"),
        postcode=extra.pop("postcode", "M20 2WH"),
        **extra,
    )
    return customers_service.create_customer(db, business_id, payload)


def make_member(db, business_id, name="Rob Aldous", skills=(("gas.boiler", 3),), **extra):
    data = CrewMemberCreate(
        name=name,
        phone=extra.pop("phone", "07700 900101"),
        home_postcode=extra.pop("home_postcode", "M21 9AB"),
        skills=[
            SkillIn(skill=skill, level=level, certified_until=today() + timedelta(days=365))
            for skill, level in skills
        ],
        **extra,
    )
    return crews_service.create_member(db, business_id, data)


def make_job(db, business_id, customer_id, lines=((1.0, 8500),), **extra):
    data = JobCreate(
        customer_id=customer_id,
        title=extra.pop("title", "Annual boiler service"),
        line_items=[
            LineItemIn(description=f"Line {index + 1}", quantity=quantity, unit_price_cents=price)
            for index, (quantity, price) in enumerate(lines)
        ],
        **extra,
    )
    return jobs_service.create_job(db, business_id, data)


def make_finished_job(db, business_id, customer_id, **extra):
    job = make_job(db, business_id, customer_id, **extra)
    return jobs_service.complete_job(db, business_id, job.id)


def make_sent_invoice(db, business_id, customer=None, **extra):
    customer = customer or make_customer(db, business_id, email="asha@example.com")
    job = make_finished_job(db, business_id, customer.id, **extra)
    invoice = invoicing_service.create_invoice_from_job(db, business_id, job.id)
    return invoicing_service.send_invoice(db, business_id, invoice.id)


def working_day(days_ahead: int = 2, region: str = "england-wales") -> date:
    """A weekday at least `days_ahead` days from now that is not a public holiday."""
    day = today() + timedelta(days=days_ahead)
    while day.weekday() >= 5 or rules.is_holiday(region, day):
        day += timedelta(days=1)
    return day


def working_time(hour: int, minute: int = 0, days_ahead: int = 2) -> datetime:
    return datetime.combine(working_day(days_ahead), time(hour, minute))
