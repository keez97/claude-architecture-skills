from datetime import timedelta

from app.core import outbox
from app.core.clock import utcnow
from app.core.config import settings
from tests.helpers import make_sent_invoice
from worker import outbox_worker


def test_worker_delivers_the_invoice_email(db, business_id, outbound):
    make_sent_invoice(db, business_id)
    outbound.calls.clear()

    assert outbox_worker.process_batch(db) == 1

    assert len(outbound.emails) == 1
    message = outbound.emails[0].json
    assert message["to"] == ["asha@example.com"]
    assert message["subject"] == "Invoice INV-00001 from Brightwater Plumbing"
    assert "Pay online:" in message["text"]
    assert outbox.pending_count(db, business_id) == 0
    assert outbox_worker.process_batch(db) == 0


def test_failed_delivery_is_retried_later(db, business_id, outbound):
    make_sent_invoice(db, business_id)
    outbound.respond("mailrelay", {"error": "unavailable"}, status=503)

    outbox_worker.process_batch(db)

    message = db.get(outbox.OutboxMessage, 1)
    assert message.status == outbox.PENDING
    assert message.attempts == 1
    assert "503" in message.last_error
    assert message.available_at > utcnow()
    assert outbox_worker.process_batch(db) == 0


def test_delivery_stops_after_the_maximum_attempts(db, business_id, outbound):
    make_sent_invoice(db, business_id)
    outbound.respond("mailrelay", {"error": "unavailable"}, status=503)

    for _ in range(settings.outbox_max_attempts):
        message = db.get(outbox.OutboxMessage, 1)
        message.available_at = utcnow() - timedelta(seconds=1)
        db.commit()
        outbox_worker.process_batch(db)

    message = db.get(outbox.OutboxMessage, 1)
    assert message.status == outbox.FAILED
    assert message.attempts == settings.outbox_max_attempts


def test_delayed_messages_wait_until_due(db, business_id):
    outbox.enqueue(db, business_id, "invoice_email", {"to": "x@example.com"}, delay_seconds=600)
    db.commit()
    assert outbox.claim_batch(db, 10) == []
