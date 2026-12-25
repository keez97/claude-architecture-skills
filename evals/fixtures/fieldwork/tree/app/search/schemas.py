from datetime import datetime

from pydantic import BaseModel, ConfigDict


class SearchHit(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    kind: str
    ref_id: int
    reference: str | None
    title: str
    indexed_at: datetime


class SearchResults(BaseModel):
    query: str
    hits: list[SearchHit]


class ReindexResult(BaseModel):
    customers: int
    jobs: int
    quotes: int
    invoices: int
    removed: int


class IndexStats(BaseModel):
    documents: dict[str, int]
    last_indexed_at: datetime | None
