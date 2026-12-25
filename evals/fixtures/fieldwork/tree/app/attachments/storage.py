"""File storage for attachments on the local volume."""

import os
import re
import uuid
from pathlib import Path

ATTACHMENTS_DIR = os.environ.get("ATTACHMENTS_DIR", "/var/lib/fieldwork/attachments")
MAX_ATTACHMENT_BYTES = int(os.environ.get("MAX_ATTACHMENT_BYTES", str(15 * 1024 * 1024)))

ALLOWED_CONTENT_TYPES = (
    "image/jpeg",
    "image/png",
    "image/heic",
    "application/pdf",
    "text/plain",
)

_SAFE = re.compile(r"[^A-Za-z0-9._-]+")


class StorageError(Exception):
    pass


def safe_filename(filename: str) -> str:
    """Strip directories and awkward characters from an uploaded file name."""
    name = Path(filename.replace("\\", "/")).name
    name = _SAFE.sub("_", name).strip("._")
    return name[:120] or "file"


def build_key(business_id: int, filename: str) -> str:
    return f"{business_id}/{uuid.uuid4().hex}/{safe_filename(filename)}"


def _path(key: str) -> Path:
    root = Path(ATTACHMENTS_DIR).resolve()
    path = (root / key).resolve()
    if root not in path.parents:
        raise StorageError("attachment key is outside the storage directory")
    return path


def save(key: str, data: bytes) -> None:
    path = _path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def load(key: str) -> bytes:
    path = _path(key)
    if not path.is_file():
        raise StorageError("the stored file is missing")
    return path.read_bytes()


def delete(key: str) -> None:
    path = _path(key)
    if path.is_file():
        path.unlink()
    try:
        path.parent.rmdir()
    except OSError:
        pass
