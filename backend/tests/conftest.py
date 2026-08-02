import os
from pathlib import Path

from dotenv import load_dotenv

# Settings are required at import time and have no defaults, so they must be
# resolved before anything imports app.config.
#
# Real credentials come from .env when present (developers run against the
# actual Postgres); the placeholders below only fill gaps so that importing the
# app never explodes in CI. Tests needing a database are guarded by
# `requires_db` and skip cleanly when one is not reachable.
load_dotenv(Path(__file__).resolve().parents[1] / ".env")

os.environ.setdefault("DATABASE_USER", "test_user")
os.environ.setdefault("DATABASE_PASSWORD", "test_password")
os.environ.setdefault("SECRET_KEY", "test-secret-key")
os.environ["APP_ENV"] = "test"  # silences SQL echo regardless of .env

import uuid  # noqa: E402

import pytest  # noqa: E402
import pytest_asyncio  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine  # noqa: E402

from app.api.deps import SYSTEM_ORG_ID, SYSTEM_USER_ID  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.database import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Organization, ProcessMap, User  # noqa: E402

settings = get_settings()

# A dedicated database, created and dropped per session, so tests never touch
# development data and can DROP SCHEMA freely.
TEST_DB_NAME = f"{settings.database_name}_test"


def _url(database: str, driver: str = "postgresql+asyncpg") -> str:
    from urllib.parse import quote_plus

    user = quote_plus(settings.database_user)
    password = quote_plus(settings.database_password)
    return (
        f"{driver}://{user}:{password}"
        f"@{settings.database_host}:{settings.database_port}/{database}"
    )


def _database_available() -> bool:
    import socket

    try:
        with socket.create_connection(
            (settings.database_host, settings.database_port), timeout=3
        ):
            return True
    except OSError:
        return False


requires_db = pytest.mark.skipif(
    not _database_available(),
    reason=f"PostgreSQL not reachable at {settings.database_host}:{settings.database_port}",
)


async def _drop_test_database(conn) -> None:
    """Drop the test database, evicting stragglers from an aborted run first."""
    await conn.exec_driver_sql(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
        f"WHERE datname = '{TEST_DB_NAME}' AND pid <> pg_backend_pid()"
    )
    await conn.exec_driver_sql(f'DROP DATABASE IF EXISTS "{TEST_DB_NAME}"')


@pytest_asyncio.fixture(scope="session", loop_scope="session")
async def test_engine():
    """Create the test database, build the schema, drop it all afterwards."""
    admin = create_async_engine(_url("postgres"), isolation_level="AUTOCOMMIT")
    async with admin.connect() as conn:
        await _drop_test_database(conn)
        await conn.exec_driver_sql(f'CREATE DATABASE "{TEST_DB_NAME}"')
    await admin.dispose()

    engine = create_async_engine(_url(TEST_DB_NAME))
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    # Committed once, mirroring the interim identity migration 002 seeds into
    # the real database. Per-test transactions see it and roll back around it.
    seed = async_sessionmaker(bind=engine, expire_on_commit=False)()
    seed.add(
        Organization(id=SYSTEM_ORG_ID, name="Default Organization", slug="default")
    )
    seed.add(
        User(
            id=SYSTEM_USER_ID,
            email="system@redworks.local",
            display_name="System User",
        )
    )
    await seed.commit()
    await seed.close()

    yield engine

    await engine.dispose()
    admin = create_async_engine(_url("postgres"), isolation_level="AUTOCOMMIT")
    async with admin.connect() as conn:
        await _drop_test_database(conn)
    await admin.dispose()


@pytest_asyncio.fixture
async def db_session(test_engine) -> AsyncSession:
    """A session bound to a transaction that is always rolled back.

    Each test therefore starts from the same seeded baseline without the cost
    of recreating the schema.
    """
    connection = await test_engine.connect()
    transaction = await connection.begin()
    session = async_sessionmaker(bind=connection, expire_on_commit=False)()

    try:
        yield session
    finally:
        await session.close()
        await transaction.rollback()
        await connection.close()


@pytest_asyncio.fixture
async def client(db_session) -> AsyncClient:
    """An API client whose requests all run inside the test's transaction."""

    async def override_get_db():
        # The endpoint must not commit — that would escape the test's
        # transaction — so flush instead and let the fixture roll back.
        yield db_session
        await db_session.flush()

    app.dependency_overrides[get_db] = override_get_db
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.clear()


@pytest_asyncio.fixture
async def process_map(db_session) -> ProcessMap:
    """A saved, empty map owned by the seeded org and user."""
    row = ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=SYSTEM_USER_ID,
        name="Test Map",
        description="fixture",
    )
    db_session.add(row)
    await db_session.flush()
    return row
