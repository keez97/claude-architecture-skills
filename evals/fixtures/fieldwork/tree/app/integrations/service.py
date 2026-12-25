"""Accounting integrations: connections, invoice export and status sync."""

import json

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import service as audit_service
from app.core.clock import utcnow
from app.core.errors import Conflict, UpstreamError, ValidationFailed, not_found
from app.core.logging import get_logger
from app.core.pagination import PageParams, paginate
from app.customers import service as customers_service
from app.integrations import export, status_map, webhooks
from app.integrations.models import AccountingConnection, ExportRecord
from app.integrations.schemas import ConnectionCreate
from app.invoicing import service as invoicing_service

logger = get_logger(__name__)

EXPORT_BATCH_LIMIT = 100


def get_active_connection(db: Session, business_id: int) -> AccountingConnection | None:
    stmt = select(AccountingConnection).where(
        AccountingConnection.business_id == business_id,
        AccountingConnection.is_active.is_(True),
    )
    return db.execute(stmt).scalars().first()


def _require_connection(db: Session, business_id: int) -> AccountingConnection:
    connection = get_active_connection(db, business_id)
    if connection is None:
        raise Conflict("no accounting package is connected")
    return connection


def list_connections(db: Session, business_id: int) -> list[AccountingConnection]:
    stmt = (
        select(AccountingConnection)
        .where(AccountingConnection.business_id == business_id)
        .order_by(AccountingConnection.created_at.desc())
    )
    return list(db.execute(stmt).scalars().all())


def connect(
    db: Session, business_id: int, data: ConnectionCreate, actor_id: int | None = None
) -> AccountingConnection:
    """Connect an accounting package. A business has one active connection at a time."""
    current = get_active_connection(db, business_id)
    if current is not None:
        current.is_active = False
    connection = AccountingConnection(
        business_id=business_id,
        provider=data.provider,
        external_org_id=data.external_org_id,
        access_token=data.access_token,
        refresh_token=data.refresh_token,
        token_expires_at=data.token_expires_at,
        sales_account_code=data.sales_account_code,
        is_active=True,
    )
    db.add(connection)
    db.flush()
    audit_service.record(
        db, business_id, actor_id, "accounting.connected", "accounting_connection",
        connection.id, {"provider": data.provider},
    )
    db.commit()
    return connection


def disconnect(db: Session, business_id: int, actor_id: int | None = None) -> None:
    connection = _require_connection(db, business_id)
    connection.is_active = False
    audit_service.record(
        db, business_id, actor_id, "accounting.disconnected", "accounting_connection",
        connection.id, {"provider": connection.provider},
    )
    db.commit()


def _record(
    db: Session,
    connection: AccountingConnection,
    entity: str,
    entity_id: int,
    status: str,
    external_id: str | None = None,
    error: str | None = None,
) -> ExportRecord:
    record = ExportRecord(
        business_id=connection.business_id,
        connection_id=connection.id,
        entity=entity,
        entity_id=entity_id,
        external_id=external_id,
        status=status,
        error=error,
    )
    db.add(record)
    return record


def export_invoice(
    db: Session, business_id: int, invoice_id: int, actor_id: int | None = None
) -> ExportRecord:
    """Push one invoice, and its customer, to the connected accounting package."""
    connection = _require_connection(db, business_id)
    invoice = invoicing_service.get_invoice(db, business_id, invoice_id)
    if invoice.status == "draft":
        raise ValidationFailed("send the invoice before exporting it")
    if invoice.external_id and invoice.external_provider == connection.provider:
        raise Conflict(f"invoice {invoice.number} has already been exported")
    customer = customers_service.get_customer(db, business_id, invoice.customer_id)

    try:
        contact_id = export.push_contact(connection, customer)
        payload = export.build_invoice_payload(
            connection.provider,
            invoice,
            contact_id,
            sales_account_code=connection.sales_account_code,
            remote_status=status_map.to_remote_status(connection.provider, invoice.status),
        )
        external_id, remote = export.push_invoice(connection, payload)
    except export.ExportError as exc:
        logger.warning("accounting export failed invoice=%s error=%s", invoice.id, exc)
        record = _record(db, connection, "invoice", invoice.id, "failed", error=str(exc))
        db.commit()
        raise UpstreamError(f"the accounting package rejected the invoice: {exc}") from exc

    record = _record(db, connection, "invoice", invoice.id, "exported", external_id=external_id)
    connection.last_export_at = utcnow()
    audit_service.record(
        db, business_id, actor_id, "invoice.exported", "invoice", invoice.id,
        {"provider": connection.provider, "external_id": external_id},
    )
    db.commit()
    invoicing_service.mark_exported(
        db,
        business_id,
        invoice.id,
        connection.provider,
        external_id,
        status_map.describe_remote(connection.provider, remote),
    )
    return record


def export_pending(
    db: Session, business_id: int, actor_id: int | None = None
) -> tuple[list[ExportRecord], int]:
    """Export every sent invoice that is not in the accounting package yet."""
    _require_connection(db, business_id)
    invoices, _ = invoicing_service.list_invoices(
        db, business_id, PageParams(limit=EXPORT_BATCH_LIMIT), unexported_only=True
    )
    records: list[ExportRecord] = []
    failed = 0
    for invoice in invoices:
        if invoice.status == "void":
            continue
        try:
            records.append(export_invoice(db, business_id, invoice.id, actor_id=actor_id))
        except UpstreamError:
            failed += 1
    return records, failed


def sync_status(db: Session, business_id: int, invoice_id: int) -> dict:
    """Re-read an exported invoice from the accounting package and compare states."""
    connection = _require_connection(db, business_id)
    invoice = invoicing_service.get_invoice(db, business_id, invoice_id)
    if not invoice.external_id:
        raise Conflict(f"invoice {invoice.number} has not been exported")
    try:
        remote = export.fetch_invoice(connection, invoice.external_id)
    except export.ExportError as exc:
        raise UpstreamError(f"could not read the invoice from the accounting package: {exc}") from exc

    label = status_map.describe_remote(connection.provider, remote)
    local_equivalent = status_map.to_local_status(connection.provider, remote)
    invoicing_service.set_external_status(db, business_id, invoice.id, label)
    return {
        "invoice_id": invoice.id,
        "external_id": invoice.external_id,
        "remote_status": label,
        "local_equivalent": local_equivalent,
        "in_step": local_equivalent == invoice.status,
    }


def handle_webhook(db: Session, provider: str, body: bytes, headers: dict) -> int:
    """Process a change notification. Returns how many invoices were refreshed."""
    webhooks.verify(provider, body, headers)
    try:
        payload = json.loads(body)
    except ValueError as exc:
        raise ValidationFailed("webhook body is not JSON") from exc

    updated = 0
    for org_id, external_invoice_id in webhooks.invoice_events(provider, payload):
        # The notification names the provider's organisation, which identifies the business.
        connection = db.execute(
            select(AccountingConnection).where(
                AccountingConnection.provider == provider,
                AccountingConnection.external_org_id == org_id,
                AccountingConnection.is_active.is_(True),
            )
        ).scalars().first()
        if connection is None:
            continue
        invoice = invoicing_service.get_by_external_id(
            db, connection.business_id, provider, external_invoice_id
        )
        if invoice is None:
            continue
        try:
            remote = export.fetch_invoice(connection, external_invoice_id)
        except export.ExportError as exc:
            logger.warning("accounting refresh failed invoice=%s error=%s", invoice.id, exc)
            continue
        invoicing_service.set_external_status(
            db, connection.business_id, invoice.id, status_map.describe_remote(provider, remote)
        )
        updated += 1
    return updated


def list_exports(
    db: Session,
    business_id: int,
    params: PageParams,
    status: str | None = None,
    entity_id: int | None = None,
) -> tuple[list[ExportRecord], int]:
    stmt = select(ExportRecord).where(ExportRecord.business_id == business_id)
    if status:
        stmt = stmt.where(ExportRecord.status == status)
    if entity_id is not None:
        stmt = stmt.where(ExportRecord.entity_id == entity_id)
    return paginate(db, stmt.order_by(ExportRecord.created_at.desc(), ExportRecord.id.desc()), params)


def get_export(db: Session, business_id: int, export_id: int) -> ExportRecord:
    record = db.execute(
        select(ExportRecord).where(
            ExportRecord.business_id == business_id, ExportRecord.id == export_id
        )
    ).scalar_one_or_none()
    if record is None:
        raise not_found("export", export_id)
    return record
