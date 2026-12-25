"""Fieldwork web application."""

from fastapi import FastAPI

from app import tables  # noqa: F401
from app.accounts.router import router as accounts_router
from app.attachments.router import router as attachments_router
from app.audit.router import router as audit_router
from app.auth.router import router as auth_router
from app.core.config import settings
from app.core.errors import register_handlers
from app.core.logging import configure_logging
from app.crews.router import router as crews_router
from app.customers.router import router as customers_router
from app.integrations.router import router as integrations_router
from app.invoicing.router import router as invoicing_router
from app.jobs.router import router as jobs_router
from app.parts.router import router as parts_router
from app.payments.router import router as payments_router
from app.quotes.router import router as quotes_router
from app.reports.router import router as reports_router
from app.scheduling.router import router as scheduling_router
from app.search.router import router as search_router

API_PREFIX = "/api"

ROUTERS = (
    accounts_router,
    auth_router,
    customers_router,
    crews_router,
    quotes_router,
    jobs_router,
    scheduling_router,
    parts_router,
    invoicing_router,
    payments_router,
    integrations_router,
    reports_router,
    search_router,
    attachments_router,
    audit_router,
)


def create_app() -> FastAPI:
    configure_logging()
    app = FastAPI(
        title="Fieldwork",
        version="1.14.0",
        docs_url="/api/docs" if settings.environment != "production" else None,
        redoc_url=None,
    )
    register_handlers(app)
    for router in ROUTERS:
        app.include_router(router, prefix=API_PREFIX)

    @app.get("/healthz", include_in_schema=False)
    def healthz() -> dict:
        return {"status": "ok"}

    return app


app = create_app()
