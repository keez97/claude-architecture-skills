"""Create a demo business with customers, crew, parts and a few jobs.

For local development only:

    python -m scripts.seed_demo
"""

import sys
from datetime import timedelta

from app import tables  # noqa: F401
from app.accounts import service as accounts_service
from app.accounts.schemas import BusinessRegister
from app.core.clock import today
from app.core.config import settings
from app.core.db import SessionLocal
from app.crews import service as crews_service
from app.crews.schemas import CrewMemberCreate, SkillIn
from app.customers import service as customers_service
from app.customers.schemas import CustomerCreate
from app.jobs import service as jobs_service
from app.jobs.schemas import JobCreate, LineItemIn
from app.parts import service as parts_service
from app.parts.schemas import PartCreate
from app.quotes import service as quotes_service
from app.quotes.schemas import QuoteCreate, QuoteLineIn

DEMO_EMAIL = "owner@brightwater.example"
DEMO_PASSWORD = "demo-password-1"

CUSTOMERS = [
    ("Asha Verma", "0161 496 0101", "14 Clyde Road", "Manchester", "M20 2WH"),
    ("Daniel Whitlock", "0161 496 0144", "3 Heaton Moor Road", "Stockport", "SK4 4NT"),
    ("Greenbank Lettings", "0161 496 0190", "Unit 2, Bridge Street", "Manchester", "M3 3BW"),
    ("Mei-Ling Zhao", "0161 496 0122", "58 Barlow Moor Road", "Manchester", "M21 8AU"),
]

CREW = [
    ("Rob Aldous", "07700 900101", "M21 9AB", False, [("gas.boiler", 3), ("unvented", 2)]),
    ("Kasia Nowak", "07700 900102", "SK4 2HD", False, [("plumbing.bathroom", 3), ("heating.general", 2)]),
    ("Jay Patel", "07700 900103", "M14 6LT", True, [("plumbing.general", 1)]),
]

PARTS = [
    ("TRV-15", "Thermostatic radiator valve 15mm", 1150, 12),
    ("FLEX-500", "Flexible tap connector 500mm", 320, 30),
    ("PUMP-UPS3", "Central heating pump UPS3", 8900, 3),
    ("INHIB-1L", "System inhibitor 1 litre", 980, 10),
]


def main() -> int:
    if settings.environment == "production":
        print("refusing to seed a production database", file=sys.stderr)
        return 1

    with SessionLocal() as db:
        business, _, _ = accounts_service.register_business(
            db,
            BusinessRegister(
                business_name="Brightwater Plumbing & Heating",
                trade="plumbing",
                email=DEMO_EMAIL,
                phone="0161 496 0000",
                postcode="M20 3BG",
                owner_name="Sam Brightwater",
                password=DEMO_PASSWORD,
            ),
        )

        customers = []
        for name, phone, line1, city, postcode in CUSTOMERS:
            customers.append(
                customers_service.create_customer(
                    db,
                    business.id,
                    CustomerCreate(
                        name=name, phone=phone, address_line1=line1, city=city, postcode=postcode
                    ),
                )
            )

        for name, phone, postcode, apprentice, skills in CREW:
            crews_service.create_member(
                db,
                business.id,
                CrewMemberCreate(
                    name=name,
                    phone=phone,
                    home_postcode=postcode,
                    is_apprentice=apprentice,
                    skills=[
                        SkillIn(
                            skill=skill,
                            level=level,
                            certified_until=today() + timedelta(days=400),
                        )
                        for skill, level in skills
                    ],
                ),
            )

        for sku, name, cost, stock in PARTS:
            parts_service.create_part(
                db,
                business.id,
                PartCreate(sku=sku, name=name, unit_cost_cents=cost, opening_stock=stock, reorder_level=2),
            )

        jobs_service.create_job(
            db,
            business.id,
            JobCreate(
                customer_id=customers[0].id,
                title="Annual boiler service",
                required_skills=["gas.boiler"],
                estimated_minutes=60,
                line_items=[LineItemIn(description="Boiler service", unit_price_cents=8500)],
            ),
        )
        jobs_service.create_job(
            db,
            business.id,
            JobCreate(
                customer_id=customers[1].id,
                title="Replace kitchen mixer tap",
                required_skills=["plumbing.general"],
                estimated_minutes=90,
                line_items=[
                    LineItemIn(description="Labour", quantity=1.5, unit_price_cents=6500),
                    LineItemIn(kind="part", description="Mixer tap", unit_price_cents=7400),
                ],
            ),
        )
        quote = quotes_service.create_quote(
            db,
            business.id,
            QuoteCreate(
                customer_id=customers[3].id,
                title="Bathroom refit",
                estimated_minutes=960,
                required_skills=["plumbing.bathroom"],
                deposit_bp=2500,
                lines=[
                    QuoteLineIn(description="Strip out and refit", quantity=16, unit_price_cents=6500),
                    QuoteLineIn(kind="part", description="Suite and brassware", unit_price_cents=142000),
                ],
            ),
        )
        quotes_service.mark_sent(db, business.id, quote.id)

    print(f"Demo business created. Sign in as {DEMO_EMAIL} / {DEMO_PASSWORD}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
