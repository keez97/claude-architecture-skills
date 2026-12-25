"""Text messages through the SMS gateway."""

import os
import re

import requests

from app.core.logging import get_logger

logger = get_logger(__name__)

SMS_API_URL = os.environ.get("SMS_API_URL", "https://api.textgate.example/v2/messages")
SMS_API_KEY = os.environ.get("SMS_API_KEY", "")
SMS_SENDER = os.environ.get("SMS_SENDER", "Fieldwork")

MAX_SEGMENTS = 3
SEGMENT_LENGTH = 153


class SmsError(Exception):
    pass


def normalise_number(number: str, default_country_code: str = "44") -> str:
    """Return a number in E.164 form. National numbers get the default country code."""
    digits = re.sub(r"[^\d+]", "", number)
    if digits.startswith("+"):
        return digits
    if digits.startswith("00"):
        return "+" + digits[2:]
    if digits.startswith("0"):
        return f"+{default_country_code}{digits[1:]}"
    return f"+{digits}"


def truncate(body: str) -> str:
    limit = MAX_SEGMENTS * SEGMENT_LENGTH
    if len(body) <= limit:
        return body
    return body[: limit - 1].rstrip() + "…"


def send_sms(to: str, body: str) -> str | None:
    """Send one text message. Returns the gateway's message id."""
    payload = {
        "from": SMS_SENDER,
        "to": normalise_number(to),
        "body": truncate(body),
    }
    response = requests.post(
        SMS_API_URL,
        json=payload,
        headers={"Authorization": f"Bearer {SMS_API_KEY}"},
    )
    if response.status_code >= 400:
        raise SmsError(f"SMS gateway returned {response.status_code}")
    message_id = response.json().get("id")
    logger.info("sms sent to=%s id=%s", payload["to"], message_id)
    return message_id
