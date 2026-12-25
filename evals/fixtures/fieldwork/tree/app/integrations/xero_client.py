"""Client for the Xero Accounting API."""

import requests

from app.core.config import settings


class XeroError(Exception):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


class XeroClient:
    def __init__(self, access_token: str, tenant_id: str):
        self._headers = {
            "Authorization": f"Bearer {access_token}",
            "Xero-tenant-id": tenant_id,
            "Accept": "application/json",
        }

    def _call(self, method: str, path: str, payload: dict | None = None) -> dict:
        url = f"{settings.xero_api_url.rstrip('/')}/{path.lstrip('/')}"
        try:
            if method == "GET":
                response = requests.get(
                    url, headers=self._headers, timeout=settings.accounting_timeout_seconds
                )
            else:
                response = requests.post(
                    url,
                    json=payload,
                    headers=self._headers,
                    timeout=settings.accounting_timeout_seconds,
                )
        except requests.RequestException as exc:
            raise XeroError(f"Xero could not be reached: {exc}") from exc
        if response.status_code >= 400:
            raise XeroError(f"Xero returned {response.status_code}", status=response.status_code)
        return response.json()

    def upsert_contact(self, payload: dict) -> dict:
        body = self._call("POST", "/Contacts", {"Contacts": [payload]})
        return body["Contacts"][0]

    def create_invoice(self, payload: dict) -> dict:
        body = self._call("POST", "/Invoices", {"Invoices": [payload]})
        return body["Invoices"][0]

    def get_invoice(self, invoice_id: str) -> dict:
        body = self._call("GET", f"/Invoices/{invoice_id}")
        return body["Invoices"][0]
