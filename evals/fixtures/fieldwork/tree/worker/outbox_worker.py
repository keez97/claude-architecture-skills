"""Outbox worker.

Polls the outbox table and delivers pending messages. Run as its own process:

    python -m worker.outbox_worker
"""

import os
import signal
import time

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.core import outbox
from app.core.logging import configure_logging, get_logger
from app.notifications import service as notifications_service

logger = get_logger("worker.outbox")

DATABASE_URL = os.environ.get(
    "DATABASE_URL", "postgresql+psycopg://fieldwork:fieldwork@localhost:5432/fieldwork_dev"
)
POLL_SECONDS = float(os.environ.get("OUTBOX_POLL_SECONDS", "5"))
BATCH_SIZE = int(os.environ.get("OUTBOX_BATCH_SIZE", "20"))

engine = create_engine(DATABASE_URL, pool_pre_ping=True)
WorkerSession = sessionmaker(bind=engine, expire_on_commit=False)

_stopping = False


def _stop(signum, frame) -> None:
    global _stopping
    _stopping = True
    logger.info("stop requested; finishing the current batch")


def process_batch(db: Session, batch_size: int = BATCH_SIZE) -> int:
    """Deliver one batch of due messages. Returns how many were handled."""
    messages = outbox.claim_batch(db, batch_size)
    for message in messages:
        try:
            notifications_service.deliver(message.kind, message.payload)
        except Exception as exc:  # noqa: BLE001 - any delivery failure is retried
            outbox.mark_failed(message, f"{type(exc).__name__}: {exc}")
            logger.warning(
                "outbox delivery failed id=%s kind=%s attempt=%s error=%s",
                message.id, message.kind, message.attempts, exc,
            )
        else:
            outbox.mark_sent(message)
    db.commit()
    return len(messages)


def run_forever() -> None:
    configure_logging()
    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    logger.info("outbox worker started poll=%ss batch=%s", POLL_SECONDS, BATCH_SIZE)
    while not _stopping:
        with WorkerSession() as db:
            handled = process_batch(db)
        if handled < BATCH_SIZE:
            time.sleep(POLL_SECONDS)
    logger.info("outbox worker stopped")


if __name__ == "__main__":
    run_forever()
