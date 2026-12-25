from app.audit import service as audit_service
from app.core.pagination import PageParams
from app.jobs import service as jobs_service
from tests.helpers import make_customer, make_job


def test_job_changes_are_recorded_against_the_actor(db, account):
    customer = make_customer(db, account.business_id)
    job = make_job(db, account.business_id, customer.id)
    jobs_service.start_job(db, account.business_id, job.id, actor_id=account.owner_id)
    jobs_service.cancel_job(db, account.business_id, job.id, "Entered twice", actor_id=account.owner_id)

    history = audit_service.history_for(db, account.business_id, "job", job.id)
    assert [entry.action for entry in history] == ["job.created", "job.started", "job.cancelled"]
    assert history[-1].actor_id == account.owner_id
    assert history[-1].detail == {"reason": "Entered twice"}


def test_audit_list_filters_by_action_prefix(client, db, account):
    customer = make_customer(db, account.business_id)
    make_job(db, account.business_id, customer.id)

    entries, total = audit_service.list_entries(
        db, account.business_id, PageParams(), action_prefix="job."
    )
    assert total == 1
    assert entries[0].action == "job.created"

    response = client.get("/api/audit", params={"entity": "business"})
    assert response.status_code == 200
    assert [item["action"] for item in response.json()["items"]] == ["business.registered"]
