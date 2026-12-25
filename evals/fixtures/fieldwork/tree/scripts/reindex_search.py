"""Rebuild the search index for every business.

Run from cron every 15 minutes:

    python -m scripts.reindex_search
"""

import sys
import time

from app import tables  # noqa: F401
from app.accounts import service as accounts_service
from app.core.db import SessionLocal
from app.core.logging import configure_logging, get_logger
from app.search import service as search_service

logger = get_logger("scripts.reindex_search")


def main() -> int:
    configure_logging()
    started = time.monotonic()
    failures = 0
    with SessionLocal() as db:
        business_ids = accounts_service.list_business_ids(db)
        for business_id in business_ids:
            try:
                counts = search_service.reindex_business(db, business_id)
            except Exception:  # noqa: BLE001 - one business must not stop the rest
                db.rollback()
                failures += 1
                logger.exception("reindex failed business=%s", business_id)
                continue
            logger.info("reindexed business=%s %s", business_id, counts)
    logger.info(
        "reindex finished businesses=%s failures=%s seconds=%.1f",
        len(business_ids), failures, time.monotonic() - started,
    )
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
