from datetime import date

from fastapi import APIRouter, Depends, Query
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from app.auth.dependencies import User, require_role
from app.core.db import get_db
from app.core.errors import Conflict
from app.integrations import service as integrations_service
from app.reports import queries, service
from app.reports.schemas import (
    AccountingMismatch,
    AgingReport,
    CrewHours,
    CustomerRevenue,
    Dashboard,
    MethodTotal,
    MonthRevenue,
    PartsUsageReport,
    QuoteConversion,
    UnbilledJob,
)

router = APIRouter(prefix="/reports", tags=["reports"])

reader = require_role("owner", "office")


@router.get("/dashboard", response_model=Dashboard)
def dashboard(user: User = Depends(reader), db: Session = Depends(get_db)):
    return service.dashboard(db, user.business_id)


@router.get("/revenue/customers", response_model=list[CustomerRevenue])
def revenue_by_customer(
    period: str | None = None,
    start: date | None = None,
    end: date | None = None,
    sort: str = "total_cents",
    descending: bool = True,
    limit: int = Query(50, ge=1, le=500),
    user: User = Depends(reader),
    db: Session = Depends(get_db),
):
    range_start, range_end = service.resolve_period(period, start, end)
    order_by = f"{sort} {'DESC' if descending else 'ASC'}"
    return queries.revenue_by_customer(
        db, user.business_id, range_start, range_end, order_by=order_by, limit=limit
    )


@router.get("/revenue/customers.csv", response_class=PlainTextResponse)
def revenue_by_customer_csv(
    period: str | None = None,
    start: date | None = None,
    end: date | None = None,
    user: User = Depends(reader),
    db: Session = Depends(get_db),
):
    range_start, range_end = service.resolve_period(period, start, end)
    rows = queries.revenue_by_customer(db, user.business_id, range_start, range_end, limit=500)
    return service.to_csv(
        rows, ["customer_name", "jobs", "net_cents", "tax_cents", "total_cents"]
    )


@router.get("/revenue/months", response_model=list[MonthRevenue])
def revenue_by_month(
    period: str | None = "year_to_date",
    start: date | None = None,
    end: date | None = None,
    user: User = Depends(reader),
    db: Session = Depends(get_db),
):
    range_start, range_end = service.resolve_period(period, start, end)
    return service.revenue_by_month(db, user.business_id, range_start, range_end)


@router.get("/unbilled", response_model=list[UnbilledJob])
def unbilled_work(user: User = Depends(reader), db: Session = Depends(get_db)):
    return service.unbilled_work(db, user.business_id)


@router.get("/aged-debtors", response_model=AgingReport)
def aged_debtors(
    as_of: date | None = None,
    user: User = Depends(reader),
    db: Session = Depends(get_db),
):
    return service.aged_debtors(db, user.business_id, as_of)


@router.get("/payments", response_model=list[MethodTotal])
def payments_by_method(
    period: str | None = None,
    start: date | None = None,
    end: date | None = None,
    user: User = Depends(reader),
    db: Session = Depends(get_db),
):
    range_start, range_end = service.resolve_period(period, start, end)
    return queries.payments_by_method(db, user.business_id, range_start, range_end)


@router.get("/crew-hours", response_model=list[CrewHours])
def crew_hours(
    period: str | None = None,
    start: date | None = None,
    end: date | None = None,
    user: User = Depends(reader),
    db: Session = Depends(get_db),
):
    range_start, range_end = service.resolve_period(period, start, end)
    return service.crew_hours(db, user.business_id, range_start, range_end)


@router.get("/quotes", response_model=QuoteConversion)
def quote_conversion(
    period: str | None = "this_quarter",
    start: date | None = None,
    end: date | None = None,
    user: User = Depends(reader),
    db: Session = Depends(get_db),
):
    range_start, range_end = service.resolve_period(period, start, end)
    return service.quote_conversion(db, user.business_id, range_start, range_end)


@router.get("/parts", response_model=PartsUsageReport)
def parts_usage(
    period: str | None = None,
    start: date | None = None,
    end: date | None = None,
    limit: int = Query(25, ge=1, le=200),
    user: User = Depends(reader),
    db: Session = Depends(get_db),
):
    range_start, range_end = service.resolve_period(period, start, end)
    return queries.parts_usage(db, user.business_id, range_start, range_end, limit=limit)


@router.get("/accounting", response_model=list[AccountingMismatch])
def accounting_mismatches(user: User = Depends(reader), db: Session = Depends(get_db)):
    connection = integrations_service.get_active_connection(db, user.business_id)
    if connection is None:
        raise Conflict("no accounting package is connected")
    return queries.accounting_mismatches(db, user.business_id, connection.provider)
