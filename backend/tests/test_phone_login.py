from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from app.api import auth
from app.main import app


@pytest.fixture(autouse=True)
def network(monkeypatch):
    monkeypatch.setattr(auth, "get_local_ip", lambda: "192.168.1.8")
    auth._phone_codes.clear()


@pytest.fixture
def phone(db):
    return TestClient(app, base_url="http://localhost")


def log_in(phone, code):
    return phone.post("/auth/phone-login", json={"code": code})


def test_code_logs_in_the_same_user_once(client, user, phone):
    data = client.post("/auth/phone-code").json()
    assert data["host"] == "192.168.1.8"
    assert data["expires_in_minutes"] == 5

    response = log_in(phone, data["code"])
    assert response.status_code == 200
    me = phone.get("/auth/me", headers={"Authorization": f"Bearer {response.json()['access_token']}"})
    assert me.json()["id"] == user.id

    assert log_in(phone, data["code"]).status_code == 400


def test_creating_a_code_needs_a_login(phone):
    assert phone.post("/auth/phone-code").status_code in (401, 403)
    assert not auth._phone_codes


def test_wrong_expired_and_replaced_codes_fail(client, phone):
    assert log_in(phone, "").status_code == 400
    assert log_in(phone, "wrong").status_code == 400

    replaced = client.post("/auth/phone-code").json()["code"]
    code = client.post("/auth/phone-code").json()["code"]
    assert log_in(phone, replaced).status_code == 400

    user_id, created_at = auth._phone_codes[code]
    auth._phone_codes[code] = (user_id, created_at - timedelta(minutes=6))
    assert log_in(phone, code).status_code == 400


def test_offline_computer_gives_a_clear_error(client, monkeypatch):
    monkeypatch.setattr(auth, "get_local_ip", lambda: None)
    response = client.post("/auth/phone-code")
    assert response.status_code == 503
    assert "not connected" in response.json()["detail"]


def test_phone_access_is_off_unless_switched_on(client, monkeypatch):
    monkeypatch.setattr(auth.settings, "PHONE_ACCESS", False)
    response = client.post("/auth/phone-code")
    assert response.status_code == 403
    assert "PHONE_ACCESS=true" in response.json()["detail"]
    assert not auth._phone_codes
