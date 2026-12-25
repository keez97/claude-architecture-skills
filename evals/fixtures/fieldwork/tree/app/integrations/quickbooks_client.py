"""Client for the QuickBooks Online Accounting API."""

import requests

from app.core.config import settings

MINOR_VERSION = "70"


class QuickBooksError(Exception):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


class QuickBooksClient:
    def __init__(self, access_token: str, realm_id: str):
        self._realm_id = realm_id
        self._headers = {
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/json",
        }

    def _url(self, path: str) -> str:
        base = settings.quickbooks_api_url.rstrip("/")
        return f"{base}/company/{self._realm_id}/{path.lstrip('/')}"

    def _call(self, method: str, path: str, payload: dict | None = None, params: dict | None = None) -> dict:
        query = {"minorversion": MINOR_VERSION, **(params or {})}
        try:
            if method == "GET":
                response = requests.get(
                    self._url(path),
                    params=query,
                    headers=self._headers,
                    timeout=settings.accounting_timeout_seconds,
                )
            else:
                response = requests.post(
                    self._url(path),
                    params=query,
                    json=payload,
                    headers=self._headers,
                    timeout=settings.accounting_timeout_seconds,
                )
        except requests.RequestException as exc:
            raise QuickBooksError(f"QuickBooks could not be reached: {exc}") from exc
        if response.status_code >= 400:
            raise QuickBooksError(
                f"QuickBooks returned {response.status_code}", status=response.status_code
            )
        return response.json()

    def find_customer(self, display_name: str) -> dict | None:
        escaped = display_name.replace("'", "\\'")
        body = self._call(
            "GET", "/query", params={"query": f"select * from Customer where DisplayName = '{escaped}'"}
        )
        customers = body.get("QueryResponse", {}).get("Customer", [])
        return customers[0] if customers else None

    def create_customer(self, payload: dict) -> dict:
        return self._call("POST", "/customer", payload)["Customer"]

    def create_invoice(self, payload: dict) -> dict:
        return self._call("POST", "/invoice", payload)["Invoice"]

    def get_invoice(self, invoice_id: str) -> dict:
        return self._call("GET", f"/invoice/{invoice_id}")["Invoice"]
