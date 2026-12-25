from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker, Session
from typing import Generator
from .config import settings

# Timestamps are stored in UTC without a timezone, so the session must not convert them
# to the time of the database server
connect_args = {"options": "-c timezone=utc"} if settings.DATABASE_URL.startswith("postgresql") else {}

engine = create_engine(
    settings.DATABASE_URL,
    connect_args=connect_args,
    pool_pre_ping=True,
    pool_size=10,
    max_overflow=20,
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def get_db() -> Generator[Session, None, None]:
    """Dependency for getting database session"""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# Columns added after the first release. create_all() only creates missing tables.
ADDED_COLUMNS = {
    "channels": {"last_published_at": "TIMESTAMP", "uploads_checked_at": "TIMESTAMP"},
    "subscriptions": {"mute_shorts": "BOOLEAN NOT NULL DEFAULT FALSE"},
}


def _add_missing_columns():
    inspector = inspect(engine)
    with engine.begin() as connection:
        for table, columns in ADDED_COLUMNS.items():
            existing = {column["name"] for column in inspector.get_columns(table)}
            for name, definition in columns.items():
                if name not in existing:
                    connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {definition}"))


def init_db():
    """Initialize database tables"""
    from . import models

    Base.metadata.create_all(bind=engine)
    _add_missing_columns()
    # create_all() does not add new indexes to tables that already exist
    for index in models.Video.__table__.indexes:
        index.create(bind=engine, checkfirst=True)

