"""
Tests run against a temporary SQLite database, so neither PostgreSQL nor a .env file is needed.

Set TEST_DATABASE_URL to use another, EMPTY database. All of its tables are dropped.
"""
import os
import tempfile

_tmp_dir = tempfile.TemporaryDirectory()
os.environ.update(
    DATABASE_URL=os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{_tmp_dir.name}/test.db",
    SYNC_LOG_PATH=f"{_tmp_dir.name}/sync.txt",
    AUTO_SYNC_INTERVAL_HOURS="4",
    BACKUP_DIR=f"{_tmp_dir.name}/backups",
    BACKUPS_TO_KEEP="3",
    SECRET_KEY="only-for-tests-" + "0" * 32,
    PHONE_ACCESS="true",
    ALLOWED_EMAILS="",
    GOOGLE_CLIENT_ID="test-client",
    GOOGLE_CLIENT_SECRET="test-client-secret",
)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import BigInteger, event
from sqlalchemy.ext.compiler import compiles


@compiles(BigInteger, "sqlite")
def _bigint_as_integer(*args, **kwargs):
    return "INTEGER"  # SQLite only auto-increments INTEGER primary keys


from app import crud, models, schemas
from app.db import Base, SessionLocal, engine, init_db
from app.main import app
from app.utils import rate_limit, sync_state
from app.utils.auth import create_access_token


@event.listens_for(engine, "connect")
def _enforce_foreign_keys(connection, _):
    if engine.dialect.name == "sqlite":
        connection.execute("PRAGMA foreign_keys=ON")


@pytest.fixture
def db():
    Base.metadata.drop_all(engine)
    init_db()
    sync_state._states.clear()
    rate_limit._attempts.clear()
    session = SessionLocal()
    yield session
    session.close()


def make_user(db, name="ann"):
    user = crud.create_user(db, schemas.UserCreate(email=f"{name}@example.com", google_id=name))
    db.add(models.GoogleToken(user_id=user.id, access_token="access", refresh_token="refresh"))
    db.commit()
    return user


def make_client(user):
    return TestClient(app, base_url="http://localhost", headers={"Authorization": f"Bearer {create_access_token({'sub': user.id})}"})


@pytest.fixture
def user(db):
    return make_user(db)


@pytest.fixture
def client(user):
    return make_client(user)
