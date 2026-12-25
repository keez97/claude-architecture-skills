import json
import time

import pytest

from app.core import outbox, security
from app.core.errors import ValidationFailed
from app.core.pagination import PageParams
from app.invoicing import service as invoicing_service
from app.payments import service as payments_service
from tests.helpers import make_sent_invoice

WEBHOOK_SECRET = "test-webhook-secret"


def signed(event: dict) -> tuple[bytes, dict]:
    body = json.dumps(event).encode()
    timestamp = str(int(time.time()))
    signature = security.sign(WEBHOOK_SECRET, f"{timestamp}.".encode() + body)
    return body, {"Paystream-Signature": f"t={timestamp},v1={signature}", "Content-Type": "application/json"}


def test_card_charge_pays_the_invoice(db, business_id, outbound):
    invoice = make_sent_invoice(db, business_id)
    outbound.respond("paystream", {"id": "ch_1001", "status": "succeeded"})

    payment = payments_service.charge_invoice(db, business_id, invoice.id, "tok_visa")

    assert payment.status == "succeeded"
    assert payment.provider_charge_id == "ch_1001"
    assert payment.amount_cents == 10200
    charge = outbound.sent("paystream")[0].json
    assert charge["amount"] == 10200
    assert charge["description"] == "Invoice INV-00001"

    invoice = invoicing_service.get_invoice(db, business_id, invoice.id)
    assert invoice.status == "paid"
    assert invoice.balance_cents == 0


def test_receipt_is_queued_with_the_payment(db, business_id, outbound):
    invoice = make_sent_invoice(db, business_id)
    outbound.respond("paystream", {"id": "ch_1002", "status": "succeeded"})
    payments_service.charge_invoice(db, business_id, invoice.id, "tok_visa", amount_cents=4000)

    kinds = [message.kind for message in outbox.claim_batch(db, 10)]
    assert kinds == ["invoice_email", "payment_receipt"]
    receipt = outbox.claim_batch(db, 10)[1].payload
    assert receipt["amount_cents"] == 4000
    assert receipt["balance_cents"] == 6200


def test_declined_card_is_recorded_and_reported(db, business_id, outbound):
    invoice = make_sent_invoice(db, business_id)
    outbound.respond("paystream", {"code": "card_declined", "message": "Insufficient funds"}, status=402)

    with pytest.raises(ValidationFailed):
        payments_service.charge_invoice(db, business_id, invoice.id, "tok_declined")

    payments, total = payments_service.list_payments(db, business_id, PageParams(), status="failed")
    assert total == 1
    assert payments[0].failure_reason == "Insufficient funds"
    assert invoicing_service.get_invoice(db, business_id, invoice.id).status == "sent"


def test_part_payment_by_bank_transfer(db, business_id):
    invoice = make_sent_invoice(db, business_id)
    payment = payments_service.record_manual_payment(
        db, business_id, invoice.id, 5000, "bank_transfer", reference="INV0000186"
    )
    assert payment.status == "succeeded"

    invoice = invoicing_service.get_invoice(db, business_id, invoice.id)
    assert invoice.status == "partially_paid"
    assert invoice.balance_cents == 5200

    with pytest.raises(ValidationFailed):
        payments_service.record_manual_payment(db, business_id, invoice.id, 9999, "cash")


def test_payment_link_is_confirmed_by_webhook(client, db, business_id, outbound):
    invoice = make_sent_invoice(db, business_id)
    outbound.respond("checkout/sessions", {"id": "cs_2001", "url": "https://pay.paystream.example/cs_2001"})

    response = client.post(f"/api/invoices/{invoice.id}/payment-link")
    assert response.status_code == 201
    assert response.json()["url"].endswith("cs_2001")
    assert response.json()["payment"]["status"] == "pending"

    body, headers = signed(
        {"id": "evt_1", "type": "charge.succeeded",
         "data": {"id": "ch_2001", "session": "cs_2001", "amount": 10200}}
    )
    response = client.post("/api/webhooks/payments", content=body, headers=headers)
    assert response.status_code == 200
    assert response.json()["result"] == "recorded"

    db.expire_all()
    assert invoicing_service.get_invoice(db, business_id, invoice.id).status == "paid"
    payments = payments_service.payments_for_invoice(db, business_id, invoice.id)
    assert [(payment.status, payment.provider_charge_id) for payment in payments] == [
        ("succeeded", "ch_2001")
    ]


def test_webhook_with_a_bad_signature_is_rejected(client):
    body, headers = signed({"id": "evt_2", "type": "charge.succeeded", "data": {}})
    headers["Paystream-Signature"] = headers["Paystream-Signature"][:-4] + "0000"
    response = client.post("/api/webhooks/payments", content=body, headers=headers)
    assert response.status_code == 401


def test_card_refund_takes_effect_when_the_provider_confirms(client, db, business_id, outbound):
    invoice = make_sent_invoice(db, business_id)
    outbound.respond("paystream", {"id": "ch_3001", "status": "succeeded"})
    payment = payments_service.charge_invoice(db, business_id, invoice.id, "tok_visa")

    payment = payments_service.request_refund(db, business_id, payment.id, "Overcharged", amount_cents=2000)
    assert payment.refund_requested_cents == 2000
    assert payment.refunded_cents == 0
    assert outbound.sent("ch_3001/refunds")[0].json["amount"] == 2000

    body, headers = signed(
        {"id": "evt_3", "type": "charge.refunded",
         "data": {"id": "ch_3001", "refund": {"id": "re_1", "amount": 2000}}}
    )
    response = client.post("/api/webhooks/payments", content=body, headers=headers)
    assert response.json()["result"] == "recorded"

    db.expire_all()
    payment = payments_service.get_payment(db, business_id, payment.id)
    assert payment.status == "partially_refunded"
    invoice = invoicing_service.get_invoice(db, business_id, invoice.id)
    assert invoice.status == "partially_paid"
    assert invoice.balance_cents == 2000


def test_cash_payment_is_refunded_straight_away(db, business_id):
    invoice = make_sent_invoice(db, business_id)
    payment = payments_service.record_manual_payment(db, business_id, invoice.id, 10200, "cash")
    payment = payments_service.request_refund(db, business_id, payment.id, "Job redone under warranty")

    assert payment.status == "refunded"
    invoice = invoicing_service.get_invoice(db, business_id, invoice.id)
    assert invoice.paid_cents == 0
    assert invoice.status == "sent"
