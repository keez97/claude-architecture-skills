"""Building and sending accounting records.

Payload builders turn Fieldwork records into the shape each accounting
package expects; push functions send them and return the remote id.
"""

from app.core.money import to_decimal
from app.integrations.models import AccountingConnection
from app.integrations.quickbooks_client import QuickBooksClient, QuickBooksError
from app.integrations.xero_client import XeroClient, XeroError

DEFAULT_XERO_ACCOUNT = "200"
QUICKBOOKS_SERVICES_ITEM = "1"


class ExportError(Exception):
    pass


def _pounds(cents: int) -> float:
    return float(to_decimal(cents) / 100)


def _client(connection: AccountingConnection):
    if connection.provider == "xero":
        return XeroClient(connection.access_token, connection.external_org_id)
    elif connection.provider == "quickbooks":
        return QuickBooksClient(connection.access_token, connection.external_org_id)
    raise ExportError(f"unknown accounting provider: {connection.provider}")


def build_contact_payload(provider: str, customer) -> dict:
    if provider == "xero":
        payload = {
            "Name": customer.name,
            "ContactNumber": f"FW-{customer.id}",
            "Addresses": [
                {
                    "AddressType": "STREET",
                    "AddressLine1": customer.address_line1 or "",
                    "AddressLine2": customer.address_line2 or "",
                    "City": customer.city or "",
                    "PostalCode": customer.postcode or "",
                }
            ],
        }
        if customer.email:
            payload["EmailAddress"] = customer.email
        if customer.phone:
            payload["Phones"] = [{"PhoneType": "DEFAULT", "PhoneNumber": customer.phone}]
        return payload
    elif provider == "quickbooks":
        payload = {
            "DisplayName": customer.name,
            "BillAddr": {
                "Line1": customer.address_line1 or "",
                "Line2": customer.address_line2 or "",
                "City": customer.city or "",
                "PostalCode": customer.postcode or "",
            },
        }
        if customer.email:
            payload["PrimaryEmailAddr"] = {"Address": customer.email}
        if customer.phone:
            payload["PrimaryPhone"] = {"FreeFormNumber": customer.phone}
        return payload
    raise ExportError(f"unknown accounting provider: {provider}")


def build_invoice_payload(
    provider: str,
    invoice,
    contact_external_id: str,
    sales_account_code: str | None = None,
    remote_status: str | None = None,
) -> dict:
    if provider == "xero":
        account = sales_account_code or DEFAULT_XERO_ACCOUNT
        tax_type = "OUTPUT2" if invoice.tax_rate_bp == 2000 else "NONE" if invoice.tax_rate_bp == 0 else "RROUTPUT"
        lines = [
            {
                "Description": line.description,
                "Quantity": line.quantity,
                "UnitAmount": _pounds(line.unit_price_cents),
                "AccountCode": account,
                "TaxType": tax_type if line.taxable else "NONE",
            }
            for line in invoice.lines
        ]
        if invoice.discount_cents:
            lines.append(
                {
                    "Description": "Discount",
                    "Quantity": 1,
                    "UnitAmount": -_pounds(invoice.discount_cents),
                    "AccountCode": account,
                    "TaxType": "NONE",
                }
            )
        return {
            "Type": "ACCREC",
            "Contact": {"ContactID": contact_external_id},
            "InvoiceNumber": invoice.number,
            "Reference": invoice.notes[:255] if invoice.notes else "",
            "Date": invoice.issued_on.isoformat(),
            "DueDate": invoice.due_on.isoformat(),
            "CurrencyCode": invoice.currency,
            "LineAmountTypes": "Exclusive",
            "Status": remote_status or "AUTHORISED",
            "LineItems": lines,
        }
    elif provider == "quickbooks":
        tax_code = "TAX" if invoice.tax_rate_bp else "NON"
        lines = [
            {
                "DetailType": "SalesItemLineDetail",
                "Description": line.description,
                "Amount": _pounds(line.amount_cents),
                "SalesItemLineDetail": {
                    "ItemRef": {"value": sales_account_code or QUICKBOOKS_SERVICES_ITEM},
                    "Qty": line.quantity,
                    "UnitPrice": _pounds(line.unit_price_cents),
                    "TaxCodeRef": {"value": tax_code if line.taxable else "NON"},
                },
            }
            for line in invoice.lines
        ]
        if invoice.discount_cents:
            lines.append(
                {
                    "DetailType": "DiscountLineDetail",
                    "Amount": _pounds(invoice.discount_cents),
                    "DiscountLineDetail": {"PercentBased": False},
                }
            )
        return {
            "DocNumber": invoice.number[:21],
            "CustomerRef": {"value": contact_external_id},
            "TxnDate": invoice.issued_on.isoformat(),
            "DueDate": invoice.due_on.isoformat(),
            "CurrencyRef": {"value": invoice.currency},
            "PrivateNote": invoice.notes[:4000] if invoice.notes else "",
            "TxnTaxDetail": {"TotalTax": _pounds(invoice.tax_cents)},
            "Line": lines,
        }
    raise ExportError(f"unknown accounting provider: {provider}")


def push_contact(connection: AccountingConnection, customer) -> str:
    """Make sure the customer exists remotely and return its remote id."""
    client = _client(connection)
    payload = build_contact_payload(connection.provider, customer)
    try:
        if connection.provider == "xero":
            return client.upsert_contact(payload)["ContactID"]
        elif connection.provider == "quickbooks":
            existing = client.find_customer(customer.name)
            if existing is not None:
                return existing["Id"]
            return client.create_customer(payload)["Id"]
    except (XeroError, QuickBooksError) as exc:
        raise ExportError(str(exc)) from exc
    raise ExportError(f"unknown accounting provider: {connection.provider}")


def push_invoice(connection: AccountingConnection, payload: dict) -> tuple[str, dict]:
    """Create the invoice remotely. Returns the remote id and the remote record."""
    client = _client(connection)
    try:
        remote = client.create_invoice(payload)
    except (XeroError, QuickBooksError) as exc:
        raise ExportError(str(exc)) from exc
    if connection.provider == "xero":
        return remote["InvoiceID"], remote
    elif connection.provider == "quickbooks":
        return remote["Id"], remote
    raise ExportError(f"unknown accounting provider: {connection.provider}")


def fetch_invoice(connection: AccountingConnection, external_id: str) -> dict:
    """Read the remote invoice as the accounting package currently has it."""
    client = _client(connection)
    try:
        return client.get_invoice(external_id)
    except (XeroError, QuickBooksError) as exc:
        raise ExportError(str(exc)) from exc
