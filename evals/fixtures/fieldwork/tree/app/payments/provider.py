"""Client for the card payment provider's HTTP API."""

import os

import requests

from app.core.logging import get_logger

logger = get_logger(__name__)

PAYMENTS_API_URL = os.environ.get("PAYMENTS_API_URL", "https://api.paystream.example/v1")
PAYMENTS_API_KEY = os.environ.get("PAYMENTS_API_KEY", "")
TIMEOUT_SECONDS = 15


class ProviderError(Exception):
    def __init__(self, message: str, code: str | None = None, status: int | None = None):
        super().__init__(message)
        self.code = code
        self.status = status


class CardDeclined(ProviderError):
    pass


def _request(method: str, path: str, payload: dict | None = None) -> dict:
    url = f"{PAYMENTS_API_URL.rstrip('/')}/{path.lstrip('/')}"
    headers = {"Authorization": f"Bearer {PAYMENTS_API_KEY}"}
    try:
        if method == "GET":
            response = requests.get(url, headers=headers, timeout=TIMEOUT_SECONDS)
        else:
            response = requests.post(url, json=payload, headers=headers, timeout=TIMEOUT_SECONDS)
    except requests.RequestException as exc:
        raise ProviderError(f"payment provider could not be reached: {exc}") from exc

    if response.status_code == 402:
        body = response.json()
        raise CardDeclined(
            body.get("message", "the card was declined"),
            code=body.get("code"),
            status=402,
        )
    if response.status_code >= 400:
        logger.warning("payment provider error status=%s path=%s", response.status_code, path)
        raise ProviderError(
            f"payment provider returned {response.status_code}", status=response.status_code
        )
    return response.json()


def create_charge(
    amount_cents: int,
    currency: str,
    source: str,
    description: str,
    metadata: dict | None = None,
) -> dict:
    """Charge a card. Returns the provider's charge object."""
    return _request(
        "POST",
        "/charges",
        {
            "amount": amount_cents,
            "currency": currency.lower(),
            "source": source,
            "description": description,
            "metadata": metadata or {},
        },
    )


def create_checkout_session(
    amount_cents: int,
    currency: str,
    description: str,
    success_url: str,
    cancel_url: str,
    metadata: dict | None = None,
) -> dict:
    """Create a hosted payment page. Returns the session with its `url`."""
    return _request(
        "POST",
        "/checkout/sessions",
        {
            "amount": amount_cents,
            "currency": currency.lower(),
            "description": description,
            "success_url": success_url,
            "cancel_url": cancel_url,
            "metadata": metadata or {},
        },
    )


def refund_charge(charge_id: str, amount_cents: int, reason: str | None = None) -> dict:
    return _request(
        "POST",
        f"/charges/{charge_id}/refunds",
        {"amount": amount_cents, "reason": reason},
    )


def get_charge(charge_id: str) -> dict:
    return _request("GET", f"/charges/{charge_id}")
