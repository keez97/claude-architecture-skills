"""Change notifications from the accounting packages.

Both packages tell us that an invoice changed, not what changed, so each event
is reduced to (organisation id, remote invoice id) and the invoice is re-read.
"""

import base64
import hashlib
import hmac

from app.core.config import settings
from app.core.errors import Unauthorised, ValidationFailed


def verify(provider: str, body: bytes, headers: dict) -> None:
    """Check the provider's signature over the raw request body."""
    if provider == "xero":
        expected = base64.b64encode(
            hmac.new(settings.xero_webhook_key.encode(), body, hashlib.sha256).digest()
        ).decode()
        supplied = headers.get("x-xero-signature", "")
    elif provider == "quickbooks":
        expected = base64.b64encode(
            hmac.new(settings.quickbooks_webhook_token.encode(), body, hashlib.sha256).digest()
        ).decode()
        supplied = headers.get("intuit-signature", "")
    else:
        raise ValidationFailed(f"unknown accounting provider: {provider}")
    if not hmac.compare_digest(expected, supplied):
        raise Unauthorised("webhook signature does not match")


def invoice_events(provider: str, payload: dict) -> list[tuple[str, str]]:
    """Reduce a webhook payload to (organisation id, remote invoice id) pairs."""
    events: list[tuple[str, str]] = []
    if provider == "xero":
        for event in payload.get("events", []):
            if event.get("eventCategory") == "INVOICE":
                events.append((event["tenantId"], event["resourceId"]))
    elif provider == "quickbooks":
        for notification in payload.get("eventNotifications", []):
            realm_id = notification.get("realmId", "")
            entities = notification.get("dataChangeEvent", {}).get("entities", [])
            for entity in entities:
                if entity.get("name") == "Invoice":
                    events.append((realm_id, entity["id"]))
    else:
        raise ValidationFailed(f"unknown accounting provider: {provider}")
    return events
