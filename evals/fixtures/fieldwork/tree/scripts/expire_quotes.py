"""Mark quotes past their validity date as expired, for every business.

Run nightly from cron:

    python -m scripts.expire_quotes
"""

import sys

from app import tables  # noqa: F401
from app.accounts import service as accounts_service
from app.core.db import SessionLocal
from app.core.logging import configure_logging, get_logger
from app.quotes import service as quotes_service

logger = get_logger("scripts.expire_quotes")


def main() -> int:
    configure_logging()
    total = 0
    with SessionLocal() as db:
        for business_id in accounts_service.list_business_ids(db):
            expired = quotes_service.expire_quotes(db, business_id)
            if expired:
                logger.info("expired quotes business=%s count=%s", business_id, expired)
            total += expired
    logger.info("expired %s quotes", total)
    return 0


if __name__ == "__main__":
    sys.exit(main())
