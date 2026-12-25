from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.auth.models import ROLES


class LoginRequest(BaseModel):
    email: str
    password: str

    @field_validator("email")
    @classmethod
    def normalise(cls, value: str) -> str:
        return value.strip().lower()


class LoginResponse(BaseModel):
    token: str
    user_id: int
    business_id: int
    role: str


class UserCreate(BaseModel):
    email: str = Field(max_length=255)
    full_name: str = Field(min_length=2, max_length=120)
    role: str = "office"
    password: str

    @field_validator("email")
    @classmethod
    def normalise(cls, value: str) -> str:
        value = value.strip().lower()
        if "@" not in value:
            raise ValueError("not a valid email address")
        return value

    @field_validator("role")
    @classmethod
    def known_role(cls, value: str) -> str:
        if value not in ROLES:
            raise ValueError(f"role must be one of {', '.join(ROLES)}")
        return value


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    full_name: str
    role: str
    is_active: bool
    last_login_at: datetime | None
    created_at: datetime


class PasswordChange(BaseModel):
    current_password: str
    new_password: str


class RoleChange(BaseModel):
    role: str

    @field_validator("role")
    @classmethod
    def known_role(cls, value: str) -> str:
        if value not in ROLES:
            raise ValueError(f"role must be one of {', '.join(ROLES)}")
        return value
