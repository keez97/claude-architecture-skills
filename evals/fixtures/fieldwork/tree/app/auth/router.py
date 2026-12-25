from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth import service
from app.auth.dependencies import bearer_token, get_current_user, require_role
from app.auth.models import User
from app.auth.schemas import (
    LoginRequest,
    LoginResponse,
    PasswordChange,
    RoleChange,
    UserCreate,
    UserRead,
)
from app.core.db import get_db

router = APIRouter(tags=["auth"])


@router.post("/auth/login", response_model=LoginResponse)
def login(data: LoginRequest, db: Session = Depends(get_db)):
    user, token = service.authenticate(db, data.email, data.password)
    return LoginResponse(token=token, user_id=user.id, business_id=user.business_id, role=user.role)


@router.post("/auth/logout", status_code=204)
def logout(token: str = Depends(bearer_token), db: Session = Depends(get_db)):
    service.revoke_token(db, token)


@router.get("/auth/me", response_model=UserRead)
def me(user: User = Depends(get_current_user)):
    return user


@router.post("/auth/password", status_code=204)
def change_password(
    data: PasswordChange,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    service.change_password(db, user, data.current_password, data.new_password)


@router.get("/users", response_model=list[UserRead])
def list_users(
    include_inactive: bool = False,
    user: User = Depends(require_role("owner", "office")),
    db: Session = Depends(get_db),
):
    return service.list_users(db, user.business_id, include_inactive=include_inactive)


@router.post("/users", response_model=UserRead, status_code=201)
def create_user(
    data: UserCreate,
    user: User = Depends(require_role("owner")),
    db: Session = Depends(get_db),
):
    return service.create_user(
        db,
        user.business_id,
        email=data.email,
        full_name=data.full_name,
        role=data.role,
        password=data.password,
        actor_id=user.id,
    )


@router.post("/users/{user_id}/role", response_model=UserRead)
def change_role(
    user_id: int,
    data: RoleChange,
    user: User = Depends(require_role("owner")),
    db: Session = Depends(get_db),
):
    return service.change_role(db, user.business_id, user_id, data.role, actor_id=user.id)


@router.post("/users/{user_id}/deactivate", response_model=UserRead)
def deactivate_user(
    user_id: int,
    user: User = Depends(require_role("owner")),
    db: Session = Depends(get_db),
):
    return service.deactivate_user(db, user.business_id, user_id, actor_id=user.id)
