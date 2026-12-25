import os

os.environ.setdefault("DATABASE_URL", "sqlite://")
os.environ.setdefault("PAYMENTS_WEBHOOK_SECRET", "test-webhook-secret")
os.environ.setdefault("XERO_WEBHOOK_KEY", "test-xero-key")
os.environ.setdefault("QUICKBOOKS_WEBHOOK_TOKEN", "test-quickbooks-token")

from dataclasses import dataclass, field  # noqa: E402

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app import tables  # noqa: E402
from app.accounts import service as accounts_service  # noqa: E402
from app.accounts.schemas import BusinessRegister  # noqa: E402
from app.core.db import get_db  # noqa: E402
from app.main import app  # noqa: E402


class FakeResponse:
    def __init__(self, status_code: int, body: dict):
        self.status_code = status_code
        self._body = body

    def json(self) -> dict:
        return self._body


@dataclass
class Call:
    method: str
    url: str
    json: dict | None = None
    params: dict | None = None
    headers: dict | None = None


@dataclass
class Outbound:
    """Stands in for every third-party HTTP API and records what was sent."""

    calls: list[Call] = field(default_factory=list)
    routes: list[tuple[str, int, object]] = field(default_factory=list)

    def respond(self, fragment: str, body, status: int = 200) -> None:
        """Answer requests whose URL contains `fragment` with this body."""
        self.routes.insert(0, (fragment, status, body))

    def handle(self, method: str, url: str, **kwargs) -> FakeResponse:
        call = Call(method, url, kwargs.get("json"), kwargs.get("params"), kwargs.get("headers"))
        self.calls.append(call)
        for fragment, status, body in self.routes:
            if fragment in url:
                return FakeResponse(status, body(call) if callable(body) else body)
        return FakeResponse(200, {"id": f"stub-{len(self.calls)}"})

    def sent(self, fragment: str) -> list[Call]:
        return [call for call in self.calls if fragment in call.url]

    @property
    def emails(self) -> list[Call]:
        return self.sent("mailrelay")

    @property
    def texts(self) -> list[Call]:
        return self.sent("textgate")


@pytest.fixture(autouse=True)
def outbound(monkeypatch) -> Outbound:
    recorder = Outbound()
    monkeypatch.setattr("requests.post", lambda url, **kw: recorder.handle("POST", url, **kw))
    monkeypatch.setattr("requests.get", lambda url, **kw: recorder.handle("GET", url, **kw))
    return recorder


@pytest.fixture()
def engine():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    tables.metadata.create_all(engine)
    yield engine
    engine.dispose()


@pytest.fixture()
def session_factory(engine):
    return sessionmaker(bind=engine, expire_on_commit=False)


@pytest.fixture()
def db(session_factory):
    with session_factory() as session:
        yield session


@dataclass
class Account:
    business_id: int
    owner_id: int
    token: str
    email: str


def _register(db, name: str, email: str) -> Account:
    business, owner_id, token = accounts_service.register_business(
        db,
        BusinessRegister(
            business_name=name,
            trade="plumbing",
            email=email,
            phone="0161 496 0000",
            postcode="M20 3BG",
            owner_name="Sam Brightwater",
            password="correct-horse-7",
        ),
    )
    return Account(business_id=business.id, owner_id=owner_id, token=token, email=email)


@pytest.fixture()
def account(db) -> Account:
    return _register(db, "Brightwater Plumbing", "sam@brightwater.example")


@pytest.fixture()
def other_account(db) -> Account:
    return _register(db, "Northgate Electrical", "office@northgate.example")


@pytest.fixture()
def business_id(account) -> int:
    return account.business_id


@pytest.fixture()
def client(session_factory, account):
    def override_get_db():
        session = session_factory()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        test_client.headers["Authorization"] = f"Bearer {account.token}"
        yield test_client
    app.dependency_overrides.clear()
