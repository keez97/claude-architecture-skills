import pytest

from app.auth import service as auth_service
from app.core.errors import Conflict, Unauthorised, ValidationFailed


def test_login_returns_a_working_token(client, account):
    response = client.post(
        "/api/auth/login", json={"email": account.email.upper(), "password": "correct-horse-7"}
    )
    assert response.status_code == 200
    token = response.json()["token"]

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["email"] == account.email


def test_login_with_incorrect_password_is_rejected(db, account):
    with pytest.raises(Unauthorised):
        auth_service.authenticate(db, account.email, "not-the-password")


def test_requests_without_a_token_are_rejected(client):
    response = client.get("/api/customers", headers={"Authorization": ""})
    assert response.status_code == 401


def test_logout_revokes_the_token(client, db, account):
    assert client.post("/api/auth/logout").status_code == 204
    assert auth_service.resolve_token(db, account.token) is None
    assert client.get("/api/auth/me").status_code == 401


def test_password_must_meet_minimum_strength(db, account):
    with pytest.raises(ValidationFailed):
        auth_service.create_user(
            db, account.business_id, "new@brightwater.example", "New Person", "office", "short1"
        )
    with pytest.raises(ValidationFailed):
        auth_service.create_user(
            db, account.business_id, "new@brightwater.example", "New Person", "office", "onlyletters"
        )


def test_deactivating_a_user_revokes_their_tokens(db, account):
    user = auth_service.create_user(
        db, account.business_id, "tech@brightwater.example", "Tess Tech", "technician", "tech-pass-33"
    )
    _, token = auth_service.authenticate(db, user.email, "tech-pass-33")
    assert auth_service.resolve_token(db, token) is not None

    auth_service.deactivate_user(db, account.business_id, user.id)
    assert auth_service.resolve_token(db, token) is None


def test_the_last_owner_cannot_be_deactivated(db, account):
    with pytest.raises(Conflict):
        auth_service.deactivate_user(db, account.business_id, account.owner_id)


def test_technicians_cannot_create_customers(client, db, account):
    auth_service.create_user(
        db, account.business_id, "tech@brightwater.example", "Tess Tech", "technician", "tech-pass-33"
    )
    _, token = auth_service.authenticate(db, "tech@brightwater.example", "tech-pass-33")
    response = client.post(
        "/api/customers", json={"name": "Walk-in"}, headers={"Authorization": f"Bearer {token}"}
    )
    assert response.status_code == 403
