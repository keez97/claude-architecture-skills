from datetime import datetime

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.audit import service
from app.audit.schemas import AuditEntryRead
from app.auth.dependencies import User, require_role
from app.core.db import get_db
from app.core.pagination import Page, PageParams, build_page, page_params

router = APIRouter(prefix="/audit", tags=["audit"])


@router.get("", response_model=Page[AuditEntryRead])
def list_entries(
    entity: str | None = None,
    entity_id: int | None = None,
    action: str | None = None,
    actor_id: int | None = None,
    since: datetime | None = None,
    params: PageParams = Depends(page_params),
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    items, total = service.list_entries(
        db,
        user.business_id,
        params,
        entity=entity,
        entity_id=entity_id,
        action_prefix=action,
        actor_id=actor_id,
        since=since,
    )
    return build_page(items, total, params)


@router.get("/{entity}/{entity_id}", response_model=list[AuditEntryRead])
def history(
    entity: str,
    entity_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.history_for(db, user.business_id, entity, entity_id)
