from fastapi import APIRouter, Depends, Header, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.attachments import service
from app.attachments.schemas import AttachmentRead
from app.auth.dependencies import User, current_business_id, get_current_user, require_role
from app.core.db import get_db
from app.core.http import raw_body

router = APIRouter(prefix="/attachments", tags=["attachments"])


@router.get("", response_model=list[AttachmentRead])
def list_attachments(
    owner_kind: str,
    owner_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.list_attachments(db, business_id, owner_kind, owner_id)


@router.post("", response_model=AttachmentRead, status_code=201)
def upload(
    owner_kind: str,
    owner_id: int,
    filename: str = Query(min_length=1, max_length=255),
    caption: str | None = Query(default=None, max_length=255),
    content_type: str = Header(default="application/octet-stream"),
    data: bytes = Depends(raw_body),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Upload a file as the raw request body, with its name in the query string."""
    return service.add_attachment(
        db,
        user.business_id,
        owner_kind,
        owner_id,
        filename,
        content_type.split(";")[0].strip(),
        data,
        caption=caption,
        actor_id=user.id,
    )


@router.get("/{attachment_id}", response_model=AttachmentRead)
def read_attachment(
    attachment_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    return service.get_attachment(db, business_id, attachment_id)


@router.get("/{attachment_id}/content")
def download(
    attachment_id: int,
    business_id: int = Depends(current_business_id),
    db: Session = Depends(get_db),
):
    attachment, data = service.read_content(db, business_id, attachment_id)
    return Response(
        content=data,
        media_type=attachment.content_type,
        headers={"Content-Disposition": f'attachment; filename="{attachment.filename}"'},
    )


@router.delete("/{attachment_id}", status_code=204)
def delete_attachment(
    attachment_id: int,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    service.delete_attachment(db, user.business_id, attachment_id, actor_id=user.id)
