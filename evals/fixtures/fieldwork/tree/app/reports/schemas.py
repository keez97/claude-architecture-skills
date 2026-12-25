from datetime import date, datetime

from pydantic import BaseModel


class CustomerRevenue(BaseModel):
    customer_id: int
    customer_name: str
    jobs: int
    net_cents: int
    tax_cents: int
    total_cents: int


class MonthRevenue(BaseModel):
    month: str
    jobs: int
    net_cents: int
    tax_cents: int
    total_cents: int


class UnbilledJob(BaseModel):
    job_id: int
    reference: str
    title: str
    customer_name: str
    completed_at: datetime | None
    total_cents: int
    days_waiting: int


class AgingBucket(BaseModel):
    label: str
    invoices: int
    balance_cents: int


class AgingCustomer(BaseModel):
    customer_id: int
    customer_name: str
    balance_cents: int
    oldest_due_on: date


class AgingReport(BaseModel):
    as_of: date
    total_balance_cents: int
    buckets: list[AgingBucket]
    customers: list[AgingCustomer]


class MethodTotal(BaseModel):
    method: str
    payments: int
    received_cents: int
    refunded_cents: int


class CrewHours(BaseModel):
    crew_member_id: int
    crew_name: str
    visits: int
    booked_minutes: int
    worked_minutes: int
    travel_minutes: int


class QuoteOutcome(BaseModel):
    status: str
    quotes: int
    total_cents: int


class QuoteConversion(BaseModel):
    decided: int
    accepted: int
    conversion_rate: float
    outcomes: list[QuoteOutcome]


class PartUsage(BaseModel):
    sku: str
    name: str
    units: int
    cost_cents: int
    value_cents: int


class PartsUsageReport(BaseModel):
    movements: int
    units: int
    parts: list[PartUsage]


class AccountingMismatch(BaseModel):
    invoice_id: int
    number: str
    status: str
    external_status: str | None
    external_id: str | None
    total_cents: int
    paid_cents: int


class StatusCount(BaseModel):
    status: str
    jobs: int
    total_cents: int


class Dashboard(BaseModel):
    period_start: datetime
    period_end: datetime
    jobs_by_status: list[StatusCount]
    revenue_total_cents: int
    unbilled_jobs: int
    unbilled_cents: int
    outstanding_cents: int
    overdue_cents: int
