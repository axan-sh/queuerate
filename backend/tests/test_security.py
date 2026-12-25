import gzip
import json
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app import backup, crud, db as database, models
from app.api import auth
from app.main import app
from app.utils import crypto, rate_limit
from tests.conftest import make_client, make_user


@pytest.fixture
def browser(db, monkeypatch):
    """A browser, with a Google login that uses the code as the name of the account"""
    create_flow = auth._create_flow

    class FakeFlow:
        def __init__(self, **kwargs):
            self.authorization_url = create_flow(**kwargs).authorization_url

        def fetch_token(self, code):
            self.credentials = SimpleNamespace(token="access", refresh_token="refresh", expiry=None, name=code)

    def build(*args, credentials, **kwargs):
        info = {"id": credentials.name, "email": f"{credentials.name}@example.com"}
        request = SimpleNamespace(execute=lambda: info)
        return SimpleNamespace(userinfo=lambda: SimpleNamespace(get=lambda: request))

    monkeypatch.setattr(auth, "_create_flow", FakeFlow)
    monkeypatch.setattr(auth, "build", build)
    return new_browser()


def new_browser():
    return TestClient(app, base_url="http://localhost", follow_redirects=False)


def start_login(browser):
    url = browser.get("/auth/login").json()["authorization_url"]
    return parse_qs(urlsplit(url).query)["state"][0]


def finish_login(browser, name, state):
    return browser.get("/auth/callback", params={"code": name, "state": state})


def log_in(browser, name):
    return finish_login(browser, name, start_login(browser))


def restore(client, content):
    content = content if isinstance(content, bytes) else json.dumps(content).encode()
    return client.post("/api/settings/restore", files={"file": ("b.json", content)})


def test_only_the_first_account_can_log_in(db, browser):
    assert log_in(browser, "ann").status_code == 307
    assert log_in(browser, "ann").status_code == 307
    assert log_in(browser, "eve").status_code == 403
    assert db.query(models.User).count() == 1


def test_allowed_accounts(db, browser, monkeypatch):
    monkeypatch.setattr(auth.settings, "ALLOWED_EMAILS", "Ann@example.com, bob@example.com")
    assert log_in(browser, "eve").status_code == 403
    assert log_in(browser, "ann").status_code == 307
    assert log_in(browser, "bob").status_code == 307


def test_login_must_end_in_the_browser_that_started_it(browser):
    state = start_login(browser)
    other = new_browser()
    assert finish_login(other, "ann", state).status_code == 400
    start_login(other)
    assert finish_login(other, "ann", state).status_code == 400
    assert finish_login(browser, "ann", state).status_code == 307
    assert finish_login(browser, "ann", state).status_code == 400  # Works once


def test_logout_ends_only_this_login(user, client):
    other = make_client(user)
    assert client.post("/auth/logout").status_code == 200
    assert client.get("/auth/me").status_code == 401
    assert client.get("/api/videos").status_code == 401
    assert other.get("/auth/me").status_code == 200


def test_google_tokens_are_encrypted(db, user):
    def stored():
        return db.execute(text("SELECT access_token, refresh_token FROM google_tokens")).one()

    assert all(value.startswith("enc:") for value in stored())

    # Tokens of an older version are encrypted at the next start
    db.execute(text("UPDATE google_tokens SET access_token = 'old', refresh_token = NULL"))
    db.commit()
    database.init_db()
    database.init_db()
    db.expire_all()
    assert stored()[0].startswith("enc:") and stored()[1] is None
    assert crud.get_google_token(db, user.id).access_token == "old"


def test_token_of_another_key_is_ignored():
    assert crypto.decrypt("enc:gAAAAABnonsense") is None


def test_restore_cannot_change_what_others_see(db, user, client):
    data = {
        "version": "3.0", "user": {"email": user.email},
        "channels": [{"yt_channel_id": "c", "title": "Real", "uploads_playlist_id": "other"}],
        "videos": [{"yt_video_id": "v", "channel_yt_id": "c", "title": "Real", "duration": "PT9M"}],
        "watch_list_items": [{"video_yt_id": "v", "status": 0}],
    }
    assert restore(client, data).status_code == 200
    assert db.query(models.Channel).one().uploads_playlist_id is None

    data["user"]["email"] = "eve@example.com"
    data["channels"][0]["title"] = data["videos"][0]["title"] = "Fake"
    assert restore(make_client(make_user(db, "eve")), data).status_code == 200
    video = client.get("/api/videos").json()[0]["video"]
    assert (video["title"], video["channel"]["title"]) == ("Real", "Real")


@pytest.mark.parametrize("change", [
    {"user": "x"},
    {"channels": [{"title": "no id"}]},
    {"channels": "x"},
    {"channels": [{"yt_channel_id": "c", "priority": "x"}]},
    {"tags": [{"name": 5}]},
])
def test_damaged_backups_give_a_plain_error(db, user, client, change):
    response = restore(client, {"version": "3.0", "user": {"email": user.email}, **change})
    assert response.status_code == 400
    assert "SQL" not in response.text and "yt_channel_id" not in response.text
    assert db.query(models.Channel).count() == 0


def test_deeply_nested_and_oversized_backups(client, monkeypatch):
    assert restore(client, b"[" * 200_000).status_code == 400
    monkeypatch.setattr(backup, "MAX_BACKUP_SIZE", 1000)
    assert restore(client, gzip.compress(b" " * 5000)).status_code == 413


def test_large_requests_are_refused(client):
    assert client.post("/auth/phone-login", content=b"x" * 1_100_000).status_code == 413


@pytest.mark.parametrize("query, status", [
    ("search=%00", 422), ("tags=%C2%B2", 200),
    ("date=0001-01-01&timezone_offset=1440", 400), ("date=9999-12-31&timezone_offset=-1440", 400),
])
def test_odd_input_is_no_server_error(client, query, status):
    assert client.get(f"/api/videos?{query}").status_code == status


def test_login_attempts_are_limited(client):
    responses = [client.post("/auth/phone-login", json={"code": "x"}) for _ in range(rate_limit.LOGIN_ATTEMPTS + 1)]
    assert [r.status_code for r in responses[-2:]] == [400, 429]
    assert client.get("/auth/me").status_code == 200


def test_headers_hosts_and_docs(client):
    response = client.get("/api/health")
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert client.get("/api/health", headers={"Host": "evil.example"}).status_code == 400
    assert client.get("/docs").status_code == client.get("/openapi.json").status_code == 404
