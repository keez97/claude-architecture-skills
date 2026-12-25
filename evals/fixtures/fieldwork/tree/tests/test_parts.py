import pytest

from app.core.errors import Conflict
from app.core.pagination import PageParams
from app.jobs import service as jobs_service
from app.parts import service as parts_service
from app.parts.schemas import PartCreate
from tests.helpers import make_customer, make_job


def make_part(db, business_id, sku="TRV-15", stock=10, **extra):
    return parts_service.create_part(
        db,
        business_id,
        PartCreate(
            sku=sku,
            name=extra.pop("name", "Thermostatic radiator valve 15mm"),
            unit_cost_cents=extra.pop("unit_cost_cents", 1150),
            opening_stock=stock,
            **extra,
        ),
    )


def test_price_defaults_to_cost_plus_markup(db, business_id):
    part = make_part(db, business_id)
    assert part.unit_price_cents == 1495
    assert part.stock_on_hand == 10

    priced = make_part(db, business_id, sku="pump-ups3", unit_cost_cents=8900, unit_price_cents=12900)
    assert priced.sku == "PUMP-UPS3"
    assert priced.unit_price_cents == 12900


def test_sku_must_be_unique(db, business_id):
    make_part(db, business_id)
    with pytest.raises(Conflict):
        make_part(db, business_id)


def test_receiving_stock_updates_level_and_cost(db, business_id):
    part = make_part(db, business_id, stock=2)
    part = parts_service.receive_stock(db, business_id, part.id, 12, unit_cost_cents=1200)
    assert part.stock_on_hand == 14
    assert part.unit_cost_cents == 1200

    movements, total = parts_service.list_movements(db, business_id, PageParams(), part_id=part.id)
    assert total == 2
    assert sorted(movement.delta for movement in movements) == [2, 12]


def test_using_a_part_bills_it_to_the_job(db, business_id):
    customer = make_customer(db, business_id)
    job = make_job(db, business_id, customer.id, lines=((1.0, 6500),))
    part = make_part(db, business_id)

    part = parts_service.use_on_job(db, business_id, part.id, job.id, 2)
    assert part.stock_on_hand == 8

    job = jobs_service.get_job(db, business_id, job.id)
    assert [(line.kind, line.quantity, line.unit_price_cents) for line in job.line_items] == [
        ("labour", 1.0, 6500),
        ("part", 2.0, 1495),
    ]
    assert job.subtotal_cents == 9490


def test_cannot_use_more_than_is_in_stock(db, business_id):
    customer = make_customer(db, business_id)
    job = make_job(db, business_id, customer.id)
    part = make_part(db, business_id, stock=1)
    with pytest.raises(Conflict):
        parts_service.use_on_job(db, business_id, part.id, job.id, 2)
    with pytest.raises(Conflict):
        parts_service.adjust_stock(db, business_id, part.id, -5, "written_off")


def test_low_stock_lists_parts_at_reorder_level(db, business_id):
    make_part(db, business_id, sku="TRV-15", stock=10, reorder_level=2)
    low = make_part(db, business_id, sku="FLEX-500", stock=2, reorder_level=2)
    assert [part.id for part in parts_service.low_stock(db, business_id)] == [low.id]
