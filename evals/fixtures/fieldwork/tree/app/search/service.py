"""Search across customers, jobs, quotes and invoices.

The index is a table of small documents. It is rebuilt per business from the
owning modules' services, by `scripts/reindex_search.py` on a schedule and on
demand from the API.
"""

import re

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.clock import utcnow
from app.core.config import settings
from app.core.errors import ValidationFailed
from app.core.money import format_money
from app.core.pagination import PageParams
from app.customers import service as customers_service
from app.invoicing import service as invoicing_service
from app.jobs import service as jobs_service
from app.quotes import service as quotes_service
from app.search.models import KINDS, SearchDocument

PAGE = 200

# J-000123, Q-000045, INV-00012 and the like.
_REFERENCE = re.compile(r"^[A-Za-z]{1,10}-\d{3,}$")


def _pages(fetch):
    """Yield every row from a paged service call."""
    offset = 0
    while True:
        rows, total = fetch(PageParams(limit=PAGE, offset=offset))
        yield from rows
        offset += PAGE
        if offset >= total or not rows:
            return


def _customer_documents(db: Session, business_id: int) -> list[dict]:
    documents = []
    offset = 0
    while True:
        customers, total = customers_service.list_customers(
            db, business_id, include_archived=False, limit=PAGE, offset=offset
        )
        for customer in customers:
            documents.append(
                {
                    "kind": "customer",
                    "ref_id": customer.id,
                    "reference": None,
                    "title": customer.name,
                    "body": " ".join(
                        part
                        for part in (customer.email, customer.phone, customer.display_address)
                        if part
                    ),
                }
            )
        offset += PAGE
        if offset >= total or not customers:
            return documents


def _job_documents(db: Session, business_id: int) -> list[dict]:
    return [
        {
            "kind": "job",
            "ref_id": job.id,
            "reference": job.reference,
            "title": f"{job.reference} {job.title}",
            "body": " ".join(part for part in (job.description, job.site_address, job.site_postcode) if part),
        }
        for job in _pages(lambda params: jobs_service.list_jobs(db, business_id, params))
    ]


def _quote_documents(db: Session, business_id: int) -> list[dict]:
    return [
        {
            "kind": "quote",
            "ref_id": quote.id,
            "reference": quote.reference,
            "title": f"{quote.reference} {quote.title}",
            "body": " ".join(part for part in (quote.description, quote.site_address) if part),
        }
        for quote in _pages(lambda params: quotes_service.list_quotes(db, business_id, params))
    ]


def _invoice_documents(db: Session, business_id: int) -> list[dict]:
    documents = []
    for invoice in _pages(lambda params: invoicing_service.list_invoices(db, business_id, params)):
        customer = customers_service.get_customer(db, business_id, invoice.customer_id)
        documents.append(
            {
                "kind": "invoice",
                "ref_id": invoice.id,
                "reference": invoice.number,
                "title": f"{invoice.number} {customer.name} "
                f"{format_money(invoice.total_cents, invoice.currency)}",
                "body": invoice.notes or "",
            }
        )
    return documents


def reindex_business(db: Session, business_id: int) -> dict:
    """Rebuild one business's search documents from the current records."""
    groups = {
        "customers": _customer_documents(db, business_id),
        "jobs": _job_documents(db, business_id),
        "quotes": _quote_documents(db, business_id),
        "invoices": _invoice_documents(db, business_id),
    }
    existing = {
        (document.kind, document.ref_id): document
        for document in db.execute(
            select(SearchDocument).where(SearchDocument.business_id == business_id)
        ).scalars()
    }
    now = utcnow()
    seen = set()
    for documents in groups.values():
        for data in documents:
            key = (data["kind"], data["ref_id"])
            seen.add(key)
            document = existing.get(key)
            if document is None:
                document = SearchDocument(business_id=business_id, kind=data["kind"], ref_id=data["ref_id"])
                db.add(document)
            document.reference = data["reference"].upper() if data["reference"] else None
            document.title = data["title"][:255]
            document.body = data["body"]
            document.indexed_at = now

    removed = 0
    for key, document in existing.items():
        if key not in seen:
            db.delete(document)
            removed += 1
    db.commit()
    return {**{name: len(documents) for name, documents in groups.items()}, "removed": removed}


def search(
    db: Session,
    business_id: int,
    text: str,
    kinds: list[str] | None = None,
    limit: int | None = None,
) -> list[SearchDocument]:
    """Find documents matching the text. A typed reference is matched exactly first."""
    term = text.strip()
    if len(term) < 2:
        raise ValidationFailed("type at least two characters to search")
    if kinds:
        unknown = sorted(set(kinds) - set(KINDS))
        if unknown:
            raise ValidationFailed(f"unknown kinds: {', '.join(unknown)}")
    limit = limit or settings.search_result_limit

    hits: list[SearchDocument] = []
    if _REFERENCE.match(term):
        exact = select(SearchDocument).where(SearchDocument.reference == term.upper())
        hits.extend(db.execute(exact).scalars().all())

    pattern = f"%{term}%"
    stmt = select(SearchDocument).where(
        SearchDocument.business_id == business_id,
        or_(
            SearchDocument.title.ilike(pattern),
            SearchDocument.body.ilike(pattern),
            SearchDocument.reference.ilike(pattern),
        ),
    )
    if kinds:
        stmt = stmt.where(SearchDocument.kind.in_(kinds))
    stmt = stmt.order_by(SearchDocument.indexed_at.desc(), SearchDocument.id.desc()).limit(limit)

    found = {document.id for document in hits}
    for document in db.execute(stmt).scalars():
        if document.id not in found:
            hits.append(document)
    return hits[:limit]


def stats(db: Session, business_id: int) -> dict:
    counts = db.execute(
        select(SearchDocument.kind, func.count(SearchDocument.id))
        .where(SearchDocument.business_id == business_id)
        .group_by(SearchDocument.kind)
    ).all()
    latest = db.execute(
        select(func.max(SearchDocument.indexed_at)).where(SearchDocument.business_id == business_id)
    ).scalar_one()
    return {"documents": {kind: count for kind, count in counts}, "last_indexed_at": latest}
