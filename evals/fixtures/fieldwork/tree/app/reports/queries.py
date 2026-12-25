"""Reporting queries.

Reports read across module tables with read-only SQL (see ADR 0001). Nothing
in this file writes. Each function returns plain dict rows.
"""

from datetime import datetime

from sqlalchemy import DateTime, bindparam, text
from sqlalchemy.orm import Session


def _rows(db: Session, sql: str, expanding: tuple[str, ...] = (), **params) -> list[dict]:
    statement = text(sql)
    typed = [
        bindparam(name, type_=DateTime())
        for name, value in params.items()
        if isinstance(value, datetime)
    ]
    typed += [bindparam(name, expanding=True) for name in expanding]
    if typed:
        statement = statement.bindparams(*typed)
    return [dict(row) for row in db.execute(statement, params).mappings().all()]


def revenue_by_customer(
    db: Session,
    business_id: int,
    start: datetime,
    end: datetime,
    order_by: str = "total_cents DESC",
    limit: int = 50,
) -> list[dict]:
    """Value of finished work per customer in a period."""
    sql = f"""
        SELECT c.id AS customer_id,
               c.name AS customer_name,
               COUNT(j.id) AS jobs,
               SUM(j.subtotal_cents - j.discount_cents) AS net_cents,
               SUM(j.tax_cents) AS tax_cents,
               SUM(j.total_cents) AS total_cents
        FROM jobs j
        JOIN customers c ON c.id = j.customer_id
        WHERE j.business_id = :business_id
          AND j.status IN ('completed', 'invoiced', 'paid')
          AND j.completed_at >= :start
          AND j.completed_at < :end
        GROUP BY c.id, c.name
        ORDER BY {order_by}
        LIMIT :limit
    """
    return _rows(db, sql, business_id=business_id, start=start, end=end, limit=limit)


def completed_jobs(db: Session, business_id: int, start: datetime, end: datetime) -> list[dict]:
    """Finished jobs in a period with their values, for revenue over time."""
    sql = """
        SELECT j.id AS job_id,
               j.reference,
               j.completed_at,
               j.subtotal_cents - j.discount_cents AS net_cents,
               j.tax_cents,
               j.total_cents
        FROM jobs j
        WHERE j.business_id = :business_id
          AND j.status IN ('completed', 'invoiced', 'paid')
          AND j.completed_at >= :start
          AND j.completed_at < :end
        ORDER BY j.completed_at
    """
    return _rows(db, sql, business_id=business_id, start=start, end=end)


def unbilled_work(db: Session, business_id: int) -> list[dict]:
    """Finished jobs that have not been invoiced yet, oldest first."""
    sql = """
        SELECT j.id AS job_id,
               j.reference,
               j.title,
               c.name AS customer_name,
               j.completed_at,
               j.total_cents
        FROM jobs j
        JOIN customers c ON c.id = j.customer_id
        WHERE j.business_id = :business_id
          AND j.status = 'completed'
        ORDER BY j.completed_at
    """
    return _rows(db, sql, business_id=business_id)


def job_status_counts(db: Session, business_id: int) -> list[dict]:
    sql = """
        SELECT j.status, COUNT(*) AS jobs, COALESCE(SUM(j.total_cents), 0) AS total_cents
        FROM jobs j
        WHERE j.business_id = :business_id
        GROUP BY j.status
        ORDER BY j.status
    """
    return _rows(db, sql, business_id=business_id)


def open_invoices(db: Session, business_id: int) -> list[dict]:
    """Invoices with a balance, for the aged-debtors report."""
    sql = """
        SELECT i.id AS invoice_id,
               i.number,
               c.id AS customer_id,
               c.name AS customer_name,
               i.issued_on,
               i.due_on,
               i.total_cents,
               i.paid_cents,
               i.total_cents - i.paid_cents AS balance_cents
        FROM invoices i
        JOIN customers c ON c.id = i.customer_id
        WHERE i.business_id = :business_id
          AND i.status IN ('sent', 'partially_paid')
        ORDER BY i.due_on, i.id
    """
    return _rows(db, sql, business_id=business_id)


def payments_by_method(db: Session, business_id: int, start: datetime, end: datetime) -> list[dict]:
    sql = """
        SELECT p.method,
               COUNT(*) AS payments,
               SUM(p.amount_cents) AS received_cents,
               SUM(p.refunded_cents) AS refunded_cents
        FROM payments p
        WHERE p.business_id = :business_id
          AND p.status IN ('succeeded', 'partially_refunded', 'refunded')
          AND p.received_at >= :start
          AND p.received_at < :end
        GROUP BY p.method
        ORDER BY received_cents DESC
    """
    return _rows(db, sql, business_id=business_id, start=start, end=end)


def finished_visits(db: Session, business_id: int, start: datetime, end: datetime) -> list[dict]:
    """Finished appointments in a period with the crew member, for hours worked."""
    sql = """
        SELECT m.id AS crew_member_id,
               m.name AS crew_name,
               a.starts_at,
               a.ends_at,
               a.started_at,
               a.finished_at,
               a.travel_minutes
        FROM appointments a
        JOIN crew_members m ON m.id = a.crew_member_id
        WHERE a.business_id = :business_id
          AND a.status = 'finished'
          AND a.starts_at >= :start
          AND a.starts_at < :end
        ORDER BY m.name, a.starts_at
    """
    return _rows(db, sql, business_id=business_id, start=start, end=end)


def quote_outcomes(db: Session, business_id: int, start: datetime, end: datetime) -> list[dict]:
    sql = """
        SELECT q.status, COUNT(*) AS quotes, COALESCE(SUM(q.total_cents), 0) AS total_cents
        FROM quotes q
        WHERE q.business_id = :business_id
          AND q.created_at >= :start
          AND q.created_at < :end
        GROUP BY q.status
        ORDER BY q.status
    """
    return _rows(db, sql, business_id=business_id, start=start, end=end)


def parts_usage(
    db: Session, business_id: int, start: datetime, end: datetime, limit: int = 25
) -> dict:
    """Parts used on jobs in a period: overall figures and the most-used parts."""
    summary = _rows(
        db,
        """
        SELECT COUNT(*) AS movements, COALESCE(SUM(-sm.delta), 0) AS units
        FROM stock_movements sm
        WHERE sm.business_id = :business_id
          AND sm.reason = 'used'
          AND sm.created_at >= :start
          AND sm.created_at < :end
        """,
        business_id=business_id,
        start=start,
        end=end,
    )[0]
    by_part = _rows(
        db,
        """
        SELECT p.sku,
               p.name,
               SUM(-sm.delta) AS units,
               SUM(-sm.delta * p.unit_cost_cents) AS cost_cents,
               SUM(-sm.delta * p.unit_price_cents) AS value_cents
        FROM stock_movements sm
        JOIN parts p ON p.id = sm.part_id
        WHERE sm.reason = 'used'
          AND sm.created_at >= :start
          AND sm.created_at < :end
        GROUP BY p.sku, p.name
        ORDER BY units DESC, p.sku
        LIMIT :limit
        """,
        start=start,
        end=end,
        limit=limit,
    )
    return {"movements": summary["movements"], "units": summary["units"], "parts": by_part}


def accounting_mismatches(db: Session, business_id: int, provider: str) -> list[dict]:
    """Exported invoices whose state here disagrees with the accounting package."""
    if provider == "xero":
        settled = ["PAID"]
        unsettled = ["AUTHORISED", "SUBMITTED", "DRAFT"]
    elif provider == "quickbooks":
        settled = ["Paid"]
        unsettled = ["Open", "Partial"]
    else:
        raise ValueError(f"unknown accounting provider: {provider}")
    sql = """
        SELECT i.id AS invoice_id,
               i.number,
               i.status,
               i.external_status,
               i.external_id,
               i.total_cents,
               i.paid_cents
        FROM invoices i
        WHERE i.business_id = :business_id
          AND i.external_provider = :provider
          AND (
                (i.status = 'paid' AND i.external_status IN :unsettled)
             OR (i.status IN ('sent', 'partially_paid') AND i.external_status IN :settled)
          )
        ORDER BY i.issued_on, i.id
    """
    return _rows(
        db,
        sql,
        expanding=("settled", "unsettled"),
        business_id=business_id,
        provider=provider,
        settled=settled,
        unsettled=unsettled,
    )
