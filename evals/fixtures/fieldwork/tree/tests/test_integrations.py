import base64
import hashlib
import hmac
import json

import pytest

from app.core.errors import Conflict, UpstreamError
from app.core.pagination import PageParams
from app.customers import service as customers_service
from app.integrations import export, status_map
from app.integrations import service as integrations_service
from app.integrations.schemas import ConnectionCreate
from app.invoicing import service as invoicing_service
from tests.helpers import make_sent_invoice


def connect(db, business_id, provider="xero"):
    return integrations_service.connect(
        db,
        business_id,
        ConnectionCreate(provider=provider, external_org_id="org-771", access_token="access-token-value"),
    )


def test_export_needs_a_connection(db, business_id):
    invoice = make_sent_invoice(db, business_id)
    with pytest.raises(Conflict):
        integrations_service.export_invoice(db, business_id, invoice.id)


def test_export_to_xero(db, business_id, outbound):
    invoice = make_sent_invoice(db, business_id)
    connect(db, business_id, "xero")
    outbound.respond("/Contacts", {"Contacts": [{"ContactID": "contact-1"}]})
    outbound.respond("/Invoices", {"Invoices": [{"InvoiceID": "xero-inv-9", "Status": "AUTHORISED"}]})

    record = integrations_service.export_invoice(db, business_id, invoice.id)

    assert record.status == "exported"
    assert record.external_id == "xero-inv-9"
    sent = outbound.sent("/Invoices")[0]
    assert sent.headers["Xero-tenant-id"] == "org-771"
    payload = sent.json["Invoices"][0]
    assert payload["InvoiceNumber"] == "INV-00001"
    assert payload["Contact"] == {"ContactID": "contact-1"}
    assert payload["LineItems"][0]["UnitAmount"] == 85.0

    invoice = invoicing_service.get_invoice(db, business_id, invoice.id)
    assert invoice.external_provider == "xero"
    assert invoice.external_status == "AUTHORISED"
    assert invoice.external_url.endswith("InvoiceID=xero-inv-9")


def test_export_to_quickbooks_reuses_an_existing_customer(db, business_id, outbound):
    invoice = make_sent_invoice(db, business_id)
    connect(db, business_id, "quickbooks")
    outbound.respond("/query", {"QueryResponse": {"Customer": [{"Id": "58"}]}})
    outbound.respond("/invoice", {"Invoice": {"Id": "130", "TotalAmt": 102.0, "Balance": 102.0}})

    record = integrations_service.export_invoice(db, business_id, invoice.id)

    assert record.external_id == "130"
    payload = outbound.sent("/invoice")[0].json
    assert payload["CustomerRef"] == {"value": "58"}
    assert payload["DocNumber"] == "INV-00001"
    assert payload["TxnTaxDetail"] == {"TotalTax": 17.0}
    assert outbound.sent("/customer") == []

    invoice = invoicing_service.get_invoice(db, business_id, invoice.id)
    assert invoice.external_status == "Open"
    assert "txnId=130" in invoice.external_url


def test_rejected_export_is_recorded(db, business_id, outbound):
    invoice = make_sent_invoice(db, business_id)
    connect(db, business_id, "xero")
    outbound.respond("/Contacts", {"Message": "validation"}, status=400)

    with pytest.raises(UpstreamError):
        integrations_service.export_invoice(db, business_id, invoice.id)

    records, total = integrations_service.list_exports(db, business_id, PageParams(), status="failed")
    assert total == 1
    assert "400" in records[0].error
    assert invoicing_service.get_invoice(db, business_id, invoice.id).external_id is None


def test_export_pending_skips_invoices_already_exported(db, business_id, outbound):
    make_sent_invoice(db, business_id)
    connect(db, business_id, "xero")
    outbound.respond("/Contacts", {"Contacts": [{"ContactID": "contact-1"}]})
    outbound.respond("/Invoices", {"Invoices": [{"InvoiceID": "xero-inv-9", "Status": "AUTHORISED"}]})

    records, failed = integrations_service.export_pending(db, business_id)
    assert (len(records), failed) == (1, 0)
    records, failed = integrations_service.export_pending(db, business_id)
    assert (len(records), failed) == (0, 0)


def test_connecting_again_replaces_the_active_connection(db, business_id):
    first = connect(db, business_id, "xero")
    second = connect(db, business_id, "quickbooks")
    active = integrations_service.get_active_connection(db, business_id)
    assert active.id == second.id
    assert active.provider == "quickbooks"
    assert not first.is_active
    assert len(integrations_service.list_connections(db, business_id)) == 2


def test_status_translation():
    assert status_map.to_local_status("xero", {"Status": "AUTHORISED", "AmountPaid": 0}) == "sent"
    assert status_map.to_local_status("xero", {"Status": "AUTHORISED", "AmountPaid": 20.0}) == "partially_paid"
    assert status_map.to_local_status("xero", {"Status": "PAID"}) == "paid"
    assert status_map.to_local_status("quickbooks", {"TotalAmt": 102.0, "Balance": 0}) == "paid"
    assert status_map.to_local_status("quickbooks", {"TotalAmt": 102.0, "Balance": 102.0}) == "sent"
    assert status_map.to_remote_status("xero", "sent") == "AUTHORISED"


def test_contact_payloads(db, business_id):
    invoice = make_sent_invoice(db, business_id)
    customer = customers_service.get_customer(db, business_id, invoice.customer_id)
    xero = export.build_contact_payload("xero", customer)
    quickbooks = export.build_contact_payload("quickbooks", customer)
    assert xero["EmailAddress"] == "asha@example.com"
    assert xero["Addresses"][0]["PostalCode"] == "M20 2WH"
    assert quickbooks["DisplayName"] == "Asha Verma"
    assert quickbooks["PrimaryEmailAddr"] == {"Address": "asha@example.com"}


def test_xero_webhook_refreshes_the_invoice_status(client, db, business_id, outbound):
    invoice = make_sent_invoice(db, business_id)
    connect(db, business_id, "xero")
    outbound.respond("/Contacts", {"Contacts": [{"ContactID": "contact-1"}]})
    outbound.respond("/Invoices", {"Invoices": [{"InvoiceID": "xero-inv-9", "Status": "AUTHORISED"}]})
    integrations_service.export_invoice(db, business_id, invoice.id)
    outbound.respond("/Invoices/xero-inv-9", {"Invoices": [{"InvoiceID": "xero-inv-9", "Status": "PAID"}]})

    body = json.dumps(
        {"events": [{"eventCategory": "INVOICE", "tenantId": "org-771", "resourceId": "xero-inv-9"}]}
    ).encode()
    signature = base64.b64encode(hmac.new(b"test-xero-key", body, hashlib.sha256).digest()).decode()
    response = client.post(
        "/api/webhooks/accounting/xero", content=body, headers={"x-xero-signature": signature}
    )
    assert response.status_code == 200
    assert response.json()["updated"] == 1

    db.expire_all()
    assert invoicing_service.get_invoice(db, business_id, invoice.id).external_status == "PAID"

    rejected = client.post(
        "/api/webhooks/accounting/xero", content=body, headers={"x-xero-signature": "nope"}
    )
    assert rejected.status_code == 401
