from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth.dependencies import User, current_business_id, require_role
from app.core.db import get_db
from app.search import service
from app.search.schemas import IndexStats, ReindexResult, SearchResults

router = APIRouter(prefix="/search", tags=["search"])


@router.get("", response_model=SearchResults)
def search(
    q: str = Query(min_length=1, max_length=120),
    kind: list[str] | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=100),
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return {"query": q, "hits": service.search(db, business_id, q, kinds=kind, limit=limit)}


@router.post("/reindex", response_model=ReindexResult)
def reindex(
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.reindex_business(db, user.business_id)


@router.get("/stats", response_model=IndexStats)
def stats(business_id: int = Depends(current_business_id), db: Session = Depends(get_db)):
    return service.stats(db, business_id)
