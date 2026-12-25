"""Request dependencies for the signed-in user and their business.

Every router imports these; they are the one place a request is tied to a
business.
"""

from collections.abc import Callable

from fastapi import Depends, Header
from sqlalchemy.orm import Session

from app.auth import service
from app.auth.models import User
from app.core.db import get_db
from app.core.errors import PermissionDenied, Unauthorised

__all__ = ["User", "bearer_token", "current_business_id", "get_current_user", "require_role"]


def bearer_token(authorization: str | None = Header(default=None)) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise Unauthorised("missing bearer token")
    return authorization[7:].strip()


def get_current_user(
    token: str = Depends(bearer_token), db: Session = Depends(get_db)
) -> User:
    user = service.resolve_token(db, token)
    if user is None:
        raise Unauthorised("token is not valid or has expired")
    return user


def current_business_id(user: User = Depends(get_current_user)) -> int:
    return user.business_id


def require_role(*roles: str) -> Callable[..., User]:
    """Dependency factory: the signed-in user must hold one of `roles`."""

    def dependency(user: User = Depends(get_current_user)) -> User:
        if user.role not in roles:
            raise PermissionDenied(f"this action needs one of: {', '.join(roles)}")
        return user

    return dependency
