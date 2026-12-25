"""Shaping report queries into the figures the reports show."""

import csv
import io
from collections import defaultdict
from datetime import date, datetime, timedelta

from sqlalchemy.orm import Session

from app.core.clock import start_of_day, today, utcnow
from app.core.errors import ValidationFailed
from app.reports import queries

PERIODS = ("this_month", "last_month", "this_quarter", "last_quarter", "year_to_date", "last_30_days")

AGING_BUCKETS = (
    ("Not yet due", None, 0),
    ("1-30 days", 1, 30),
    ("31-60 days", 31, 60),
    ("61-90 days", 61, 90),
    ("Over 90 days", 91, None),
)


def _month_start(day: date) -> date:
    return day.replace(day=1)


def _add_months(day: date, months: int) -> date:
    index = day.year * 12 + (day.month - 1) + months
    return date(index // 12, index % 12 + 1, 1)


def _quarter_start(day: date) -> date:
    return date(day.year, 3 * ((day.month - 1) // 3) + 1, 1)


def resolve_period(
    period: str | None, start: date | None, end: date | None, on: date | None = None
) -> tuple[datetime, datetime]:
    """Turn a named period or explicit dates into a half-open [start, end) range."""
    if start is not None or end is not None:
        if start is None or end is None:
            raise ValidationFailed("give both start and end, or a named period")
        if end < start:
            raise ValidationFailed("end must not be before start")
        return start_of_day(start), start_of_day(end + timedelta(days=1))

    day = on or today()
    name = period or "this_month"
    if name == "this_month":
        first, last = _month_start(day), _add_months(_month_start(day), 1)
    elif name == "last_month":
        first, last = _add_months(_month_start(day), -1), _month_start(day)
    elif name == "this_quarter":
        first, last = _quarter_start(day), _add_months(_quarter_start(day), 3)
    elif name == "last_quarter":
        first, last = _add_months(_quarter_start(day), -3), _quarter_start(day)
    elif name == "year_to_date":
        first, last = date(day.year, 1, 1), day + timedelta(days=1)
    elif name == "last_30_days":
        first, last = day - timedelta(days=29), day + timedelta(days=1)
    else:
        raise ValidationFailed(f"period must be one of {', '.join(PERIODS)}")
    return start_of_day(first), start_of_day(last)


def _as_datetime(value) -> datetime | None:
    if value is None or isinstance(value, datetime):
        return value
    return datetime.fromisoformat(str(value))


def _as_date(value) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return date.fromisoformat(str(value)[:10])


def revenue_by_month(db: Session, business_id: int, start: datetime, end: datetime) -> list[dict]:
    months: dict[str, dict] = defaultdict(
        lambda: {"jobs": 0, "net_cents": 0, "tax_cents": 0, "total_cents": 0}
    )
    for row in queries.completed_jobs(db, business_id, start, end):
        key = _as_datetime(row["completed_at"]).strftime("%Y-%m")
        bucket = months[key]
        bucket["jobs"] += 1
        bucket["net_cents"] += row["net_cents"] or 0
        bucket["tax_cents"] += row["tax_cents"] or 0
        bucket["total_cents"] += row["total_cents"] or 0
    return [{"month": key, **months[key]} for key in sorted(months)]


def unbilled_work(db: Session, business_id: int) -> list[dict]:
    now = utcnow()
    rows = []
    for row in queries.unbilled_work(db, business_id):
        completed_at = _as_datetime(row["completed_at"])
        waiting = (now - completed_at).days if completed_at else 0
        rows.append({**row, "completed_at": completed_at, "days_waiting": max(0, waiting)})
    return rows


def aged_debtors(db: Session, business_id: int, as_of: date | None = None) -> dict:
    """Outstanding invoice balances grouped by how overdue they are."""
    day = as_of or today()
    buckets = [{"label": label, "invoices": 0, "balance_cents": 0} for label, _, _ in AGING_BUCKETS]
    customers: dict[int, dict] = {}
    total = 0
    for row in queries.open_invoices(db, business_id):
        due_on = _as_date(row["due_on"])
        days_overdue = (day - due_on).days
        balance = row["balance_cents"]
        total += balance
        for index, (_, low, high) in enumerate(AGING_BUCKETS):
            if low is None:
                matches = days_overdue <= 0
            elif high is None:
                matches = days_overdue >= low
            else:
                matches = low <= days_overdue <= high
            if matches:
                buckets[index]["invoices"] += 1
                buckets[index]["balance_cents"] += balance
                break
        entry = customers.setdefault(
            row["customer_id"],
            {
                "customer_id": row["customer_id"],
                "customer_name": row["customer_name"],
                "balance_cents": 0,
                "oldest_due_on": due_on,
            },
        )
        entry["balance_cents"] += balance
        entry["oldest_due_on"] = min(entry["oldest_due_on"], due_on)
    ranked = sorted(customers.values(), key=lambda item: -item["balance_cents"])
    return {"as_of": day, "total_balance_cents": total, "buckets": buckets, "customers": ranked}


def crew_hours(db: Session, business_id: int, start: datetime, end: datetime) -> list[dict]:
    summary: dict[int, dict] = {}
    for row in queries.finished_visits(db, business_id, start, end):
        entry = summary.setdefault(
            row["crew_member_id"],
            {
                "crew_member_id": row["crew_member_id"],
                "crew_name": row["crew_name"],
                "visits": 0,
                "booked_minutes": 0,
                "worked_minutes": 0,
                "travel_minutes": 0,
            },
        )
        starts_at, ends_at = _as_datetime(row["starts_at"]), _as_datetime(row["ends_at"])
        started_at = _as_datetime(row["started_at"]) or starts_at
        finished_at = _as_datetime(row["finished_at"]) or ends_at
        entry["visits"] += 1
        entry["booked_minutes"] += int((ends_at - starts_at).total_seconds() // 60)
        entry["worked_minutes"] += max(0, int((finished_at - started_at).total_seconds() // 60))
        entry["travel_minutes"] += row["travel_minutes"] or 0
    return sorted(summary.values(), key=lambda item: item["crew_name"])


def quote_conversion(db: Session, business_id: int, start: datetime, end: datetime) -> dict:
    outcomes = queries.quote_outcomes(db, business_id, start, end)
    counts = {row["status"]: row["quotes"] for row in outcomes}
    accepted = counts.get("accepted", 0)
    decided = accepted + counts.get("declined", 0) + counts.get("expired", 0)
    rate = round(accepted / decided, 3) if decided else 0.0
    return {"decided": decided, "accepted": accepted, "conversion_rate": rate, "outcomes": outcomes}


def dashboard(db: Session, business_id: int) -> dict:
    """Headline figures for the current month."""
    start, end = resolve_period("this_month", None, None)
    day = today()
    unbilled = queries.unbilled_work(db, business_id)
    open_invoices = queries.open_invoices(db, business_id)
    revenue = sum(row["total_cents"] or 0 for row in queries.completed_jobs(db, business_id, start, end))
    return {
        "period_start": start,
        "period_end": end,
        "jobs_by_status": queries.job_status_counts(db, business_id),
        "revenue_total_cents": revenue,
        "unbilled_jobs": len(unbilled),
        "unbilled_cents": sum(row["total_cents"] or 0 for row in unbilled),
        "outstanding_cents": sum(row["balance_cents"] for row in open_invoices),
        "overdue_cents": sum(
            row["balance_cents"] for row in open_invoices if _as_date(row["due_on"]) < day
        ),
    }


def to_csv(rows: list[dict], columns: list[str]) -> str:
    """Render report rows as CSV with the given column order."""
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=columns, extrasaction="ignore", lineterminator="\n")
    writer.writeheader()
    for row in rows:
        writer.writerow({column: row.get(column, "") for column in columns})
    return buffer.getvalue()
