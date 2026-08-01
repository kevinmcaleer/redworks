"""SQLAlchemy engine and session setup.

Uses a local SQLite database file (redworks.db) in the project root so the
app is single-user / local-first with zero external dependencies.
"""
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

# Store the DB file at the repository root regardless of where uvicorn is run.
DB_PATH = Path(__file__).resolve().parents[2] / "redworks.db"
SQLALCHEMY_DATABASE_URL = f"sqlite:///{DB_PATH}"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    # check_same_thread is a SQLite-only requirement for FastAPI's threadpool.
    connect_args={"check_same_thread": False},
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    """Base class for all ORM models."""


def get_db():
    """FastAPI dependency that yields a scoped session and always closes it."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
