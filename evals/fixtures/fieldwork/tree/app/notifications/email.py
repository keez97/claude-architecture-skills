"""Transactional email through the mail relay's HTTP API."""

import requests

from app.core.config import settings
from app.core.logging import get_logger

logger = get_logger(__name__)


class EmailError(Exception):
    pass


def send_email(
    to: str,
    subject: str,
    body: str,
    reply_to: str | None = None,
    attachments: list[dict] | None = None,
) -> str | None:
    """Send one plain-text email. Returns the relay's message id."""
    message = {
        "from": settings.email_from,
        "to": [to],
        "subject": subject,
        "text": body,
    }
    if reply_to:
        message["reply_to"] = reply_to
    if attachments:
        message["attachments"] = attachments

    response = requests.post(
        settings.email_api_url,
        json=message,
        headers={"Authorization": f"Bearer {settings.email_api_key}"},
        timeout=settings.email_timeout_seconds,
    )
    if response.status_code >= 400:
        raise EmailError(f"mail relay returned {response.status_code} for {to}")
    message_id = response.json().get("id")
    logger.info("email sent to=%s subject=%r id=%s", to, subject, message_id)
    return message_id
