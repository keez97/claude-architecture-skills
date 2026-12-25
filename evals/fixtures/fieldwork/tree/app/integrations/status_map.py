"""Translating invoice statuses between Fieldwork and the accounting packages."""

XERO_TO_LOCAL = {
    "DRAFT": "draft",
    "SUBMITTED": "draft",
    "AUTHORISED": "sent",
    "PAID": "paid",
    "VOIDED": "void",
    "DELETED": "void",
}

LOCAL_TO_XERO = {
    "draft": "DRAFT",
    "sent": "AUTHORISED",
    "partially_paid": "AUTHORISED",
    "paid": "AUTHORISED",
    "void": "VOIDED",
}


def to_local_status(provider: str, remote: dict) -> str | None:
    """The Fieldwork invoice status that matches a remote invoice."""
    if provider == "xero":
        status = XERO_TO_LOCAL.get(remote.get("Status", ""))
        if status == "sent" and float(remote.get("AmountPaid") or 0) > 0:
            return "partially_paid"
        return status
    elif provider == "quickbooks":
        # QuickBooks has no status field; it is worked out from the balance.
        if remote.get("PrivateNote", "").startswith("Voided"):
            return "void"
        total = float(remote.get("TotalAmt") or 0)
        balance = float(remote.get("Balance") or 0)
        if total > 0 and balance == 0:
            return "paid"
        if balance < total:
            return "partially_paid"
        return "sent"
    raise ValueError(f"unknown accounting provider: {provider}")


def to_remote_status(provider: str, local_status: str) -> str | None:
    """The status to send when creating an invoice remotely."""
    if provider == "xero":
        return LOCAL_TO_XERO.get(local_status)
    elif provider == "quickbooks":
        return None
    raise ValueError(f"unknown accounting provider: {provider}")


def describe_remote(provider: str, remote: dict) -> str:
    """A short label for the remote state, stored on the invoice for display."""
    if provider == "xero":
        return remote.get("Status", "UNKNOWN")
    elif provider == "quickbooks":
        total = float(remote.get("TotalAmt") or 0)
        balance = float(remote.get("Balance") or 0)
        if total > 0 and balance == 0:
            return "Paid"
        if balance < total:
            return "Partial"
        return "Open"
    raise ValueError(f"unknown accounting provider: {provider}")
