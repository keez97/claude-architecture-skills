import pytest

from app.accounts import service as accounts_service
from app.accounts.schemas import BusinessRegister, BusinessUpdate
from app.auth import service as auth_service
from app.core.errors import Conflict


def test_registration_creates_business_and_owner(db, account):
    business = accounts_service.get_business(db, account.business_id)
    owner = auth_service.get_user(db, account.business_id, account.owner_id)

    assert business.name == "Brightwater Plumbing"
    assert business.tax_rate_bp == 2000
    assert owner.role == "owner"
    assert auth_service.resolve_token(db, account.token).id == owner.id


def test_registration_rejects_an_email_already_in_use(db, account):
    with pytest.raises(Conflict):
        accounts_service.register_business(
            db,
            BusinessRegister(
                business_name="Another Firm",
                email=account.email,
                owner_name="Someone Else",
                password="another-pass-9",
            ),
        )


def test_update_business_normalises_prefix_and_postcode(db, account):
    business = accounts_service.update_business(
        db, account.business_id, BusinessUpdate(invoice_prefix="bw", postcode="m20 3bg ")
    )
    assert business.invoice_prefix == "BW"
    assert business.postcode == "M20 3BG"


def test_only_owner_may_change_business_settings(client, db, account):
    auth_service.create_user(
        db, account.business_id, "office@brightwater.example", "Olive Office", "office", "office-pass-22"
    )
    _, token = auth_service.authenticate(db, "office@brightwater.example", "office-pass-22")

    response = client.patch(
        "/api/business", json={"tax_rate_bp": 0}, headers={"Authorization": f"Bearer {token}"}
    )
    assert response.status_code == 403

    response = client.patch("/api/business", json={"tax_rate_bp": 0})
    assert response.status_code == 200
    assert response.json()["tax_rate_bp"] == 0
