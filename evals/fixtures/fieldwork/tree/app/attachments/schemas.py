from datetime import datetime

from pydantic import BaseModel, ConfigDict


class AttachmentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    owner_kind: str
    owner_id: int
    filename: str
    content_type: str
    size_bytes: int
    caption: str | None
    uploaded_by: int | None
    created_at: datetime
