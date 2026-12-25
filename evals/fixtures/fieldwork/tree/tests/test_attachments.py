import pytest

from app.attachments import service as attachments_service
from app.attachments import storage
from app.core.errors import NotFound, ValidationFailed
from tests.helpers import make_customer, make_job


@pytest.fixture(autouse=True)
def attachments_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, "ATTACHMENTS_DIR", str(tmp_path))
    return tmp_path


def test_upload_list_download_and_delete(client, db, business_id, attachments_dir):
    customer = make_customer(db, business_id)
    job = make_job(db, business_id, customer.id)

    response = client.post(
        "/api/attachments",
        params={"owner_kind": "job", "owner_id": job.id, "filename": "before photo.jpg"},
        content=b"jpeg-bytes",
        headers={"Content-Type": "image/jpeg"},
    )
    assert response.status_code == 201
    attachment = response.json()
    assert attachment["filename"] == "before_photo.jpg"
    assert attachment["size_bytes"] == 10

    listed = client.get("/api/attachments", params={"owner_kind": "job", "owner_id": job.id})
    assert [item["id"] for item in listed.json()] == [attachment["id"]]

    download = client.get(f"/api/attachments/{attachment['id']}/content")
    assert download.content == b"jpeg-bytes"
    assert download.headers["content-type"] == "image/jpeg"

    assert client.delete(f"/api/attachments/{attachment['id']}").status_code == 204
    assert list(attachments_dir.rglob("*.jpg")) == []


def test_unsupported_types_and_empty_files_are_rejected(db, business_id):
    customer = make_customer(db, business_id)
    with pytest.raises(ValidationFailed):
        attachments_service.add_attachment(
            db, business_id, "customer", customer.id, "tool.exe", "application/x-msdownload", b"MZ"
        )
    with pytest.raises(ValidationFailed):
        attachments_service.add_attachment(
            db, business_id, "customer", customer.id, "empty.pdf", "application/pdf", b""
        )


def test_attaching_to_a_record_that_does_not_exist(db, business_id):
    with pytest.raises(NotFound):
        attachments_service.add_attachment(
            db, business_id, "job", 404, "sheet.pdf", "application/pdf", b"%PDF"
        )


def test_file_names_are_made_safe():
    assert storage.safe_filename("../../etc/passwd") == "passwd"
    assert storage.safe_filename("C:\\Users\\rob\\gas cert (2025).pdf") == "gas_cert_2025_.pdf"
    assert storage.build_key(7, "a b.png").startswith("7/")
