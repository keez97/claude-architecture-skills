from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.accounts import service
from app.accounts.schemas import BusinessRead, BusinessRegister, BusinessUpdate, RegistrationResult
from app.auth.dependencies import User, current_business_id, get_current_user, require_role
from app.core.db import get_db

router = APIRouter(tags=["accounts"])


@router.post("/register", response_model=RegistrationResult, status_code=201)
def register(data: BusinessRegister, db: Session = Depends(get_db)):
    business, owner_id, token = service.register_business(db, data)
    return {"business": business, "owner_user_id": owner_id, "token": token}


@router.get("/business", response_model=BusinessRead)
def read_business(
    business_id: int = Depends(current_business_id), db: Session = Depends(get_db)
):
    return service.get_business(db, business_id)


@router.patch("/business", response_model=BusinessRead)
def update_business(
    data: BusinessUpdate,
    user: User = Depends(require_role("owner")),
    db: Session = Depends(get_db),
):
    return service.update_business(db, user.business_id, data, actor_id=user.id)


@router.get("/business/me", response_model=dict)
def whoami(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    business = service.get_business(db, user.business_id)
    return {
        "user": {"id": user.id, "email": user.email, "full_name": user.full_name, "role": user.role},
        "business": {"id": business.id, "name": business.name, "currency": business.currency},
    }
