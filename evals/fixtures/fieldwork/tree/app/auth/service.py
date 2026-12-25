"""Users, passwords and bearer tokens."""

from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.audit import service as audit_service
from app.auth.models import AuthToken, User
from app.core import security
from app.core.clock import utcnow
from app.core.config import settings
from app.core.errors import Conflict, Unauthorised, ValidationFailed, not_found


def _check_password_strength(password: str) -> None:
    if len(password) < settings.password_min_length:
        raise ValidationFailed(
            f"password must be at least {settings.password_min_length} characters"
        )
    if password.isalpha() or password.isdigit():
        raise ValidationFailed("password must mix letters with digits or symbols")


def email_in_use(db: Session, email: str) -> bool:
    # Email addresses are unique across all businesses because they are the login.
    stmt = select(User.id).where(func.lower(User.email) == email.strip().lower())
    return db.execute(stmt).first() is not None


def create_user(
    db: Session,
    business_id: int,
    email: str,
    full_name: str,
    role: str,
    password: str,
    actor_id: int | None = None,
    commit: bool = True,
) -> User:
    email = email.strip().lower()
    if email_in_use(db, email):
        raise Conflict("an account with this email already exists")
    _check_password_strength(password)
    user = User(
        business_id=business_id,
        email=email,
        full_name=full_name.strip(),
        role=role,
        password_hash=security.hash_password(password),
    )
    db.add(user)
    db.flush()
    audit_service.record(db, business_id, actor_id, "user.created", "user", user.id, {"role": role})
    if commit:
        db.commit()
    return user


def authenticate(db: Session, email: str, password: str) -> tuple[User, str]:
    """Check credentials and issue a bearer token."""
    user = db.execute(
        select(User).where(func.lower(User.email) == email.strip().lower())
    ).scalar_one_or_none()
    if user is None or not user.is_active:
        raise Unauthorised("incorrect email or password")
    if not security.verify_password(password, user.password_hash):
        raise Unauthorised("incorrect email or password")

    raw = security.new_token()
    now = utcnow()
    db.add(
        AuthToken(
            business_id=user.business_id,
            user_id=user.id,
            token_hash=security.hash_token(raw),
            created_at=now,
            expires_at=now + timedelta(hours=settings.token_ttl_hours),
        )
    )
    user.last_login_at = now
    db.commit()
    return user, raw


def resolve_token(db: Session, raw_token: str) -> User | None:
    """Return the user a bearer token belongs to, or None if it is not valid."""
    token = db.execute(
        select(AuthToken).where(AuthToken.token_hash == security.hash_token(raw_token))
    ).scalar_one_or_none()
    if token is None or token.revoked_at is not None or token.expires_at <= utcnow():
        return None
    user = db.execute(
        select(User).where(User.id == token.user_id, User.business_id == token.business_id)
    ).scalar_one_or_none()
    if user is None or not user.is_active:
        return None
    return user


def revoke_token(db: Session, raw_token: str) -> None:
    token = db.execute(
        select(AuthToken).where(AuthToken.token_hash == security.hash_token(raw_token))
    ).scalar_one_or_none()
    if token is not None and token.revoked_at is None:
        token.revoked_at = utcnow()
        db.commit()


def get_user(db: Session, business_id: int, user_id: int) -> User:
    user = db.execute(
        select(User).where(User.business_id == business_id, User.id == user_id)
    ).scalar_one_or_none()
    if user is None:
        raise not_found("user", user_id)
    return user


def list_users(db: Session, business_id: int, include_inactive: bool = False) -> list[User]:
    stmt = select(User).where(User.business_id == business_id).order_by(User.full_name)
    if not include_inactive:
        stmt = stmt.where(User.is_active.is_(True))
    return list(db.execute(stmt).scalars().all())


def change_role(
    db: Session, business_id: int, user_id: int, role: str, actor_id: int | None = None
) -> User:
    user = get_user(db, business_id, user_id)
    if user.role == "owner" and role != "owner" and _owner_count(db, business_id) <= 1:
        raise Conflict("a business must keep at least one owner")
    user.role = role
    audit_service.record(db, business_id, actor_id, "user.role_changed", "user", user.id, {"role": role})
    db.commit()
    return user


def deactivate_user(
    db: Session, business_id: int, user_id: int, actor_id: int | None = None
) -> User:
    user = get_user(db, business_id, user_id)
    if user.role == "owner" and _owner_count(db, business_id) <= 1:
        raise Conflict("a business must keep at least one owner")
    user.is_active = False
    now = utcnow()
    tokens = db.execute(
        select(AuthToken).where(
            AuthToken.business_id == business_id,
            AuthToken.user_id == user.id,
            AuthToken.revoked_at.is_(None),
        )
    ).scalars()
    for token in tokens:
        token.revoked_at = now
    audit_service.record(db, business_id, actor_id, "user.deactivated", "user", user.id)
    db.commit()
    return user


def change_password(db: Session, user: User, current_password: str, new_password: str) -> None:
    if not security.verify_password(current_password, user.password_hash):
        raise Unauthorised("current password is incorrect")
    _check_password_strength(new_password)
    user.password_hash = security.hash_password(new_password)
    audit_service.record(db, user.business_id, user.id, "user.password_changed", "user", user.id)
    db.commit()


def _owner_count(db: Session, business_id: int) -> int:
    stmt = select(func.count(User.id)).where(
        User.business_id == business_id, User.role == "owner", User.is_active.is_(True)
    )
    return db.execute(stmt).scalar_one()
