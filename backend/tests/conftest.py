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
os.environ["BCRYPT_ROUNDS"] = "4"  # cheapest legal cost; these are throwaway hashes
# Overridden, not defaulted: a developer running Mailpit locally must not make
# the suite behave differently from CI. Tests that want mail configured say so.
os.environ["SMTP_HOST"] = ""
os.environ["SMTP_USER"] = ""
os.environ["SMTP_PASSWORD"] = ""
os.environ["SMTP_USE_TLS"] = "true"

import uuid  # noqa: E402

import pytest  # noqa: E402
import pytest_asyncio  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine  # noqa: E402

from app.api.deps import SYSTEM_ORG_ID, SYSTEM_USER_ID  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.database import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import (  # noqa: E402
    Organization,
    OrganizationMember,
    ProcessMap,
    User,
    roles,
)
from app.services import auth as auth_service  # noqa: E402
from app.services import properties as properties_service  # noqa: E402
from app.services import security  # noqa: E402

settings = get_settings()

# A dedicated database, created and dropped per session, so tests never touch
# development data and can DROP SCHEMA freely.
TEST_DB_NAME = f"{settings.database_name}_test"

# Host the ASGI client presents as; cookies are scoped to it. The client
# speaks https so that Secure cookies are actually sent — testing over http
# would silently drop every session cookie and prove nothing.
TEST_HOST = "test"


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
    await seed.flush()
    seed.add(
        OrganizationMember(
            id=uuid.uuid4(),
            organization_id=SYSTEM_ORG_ID,
            user_id=SYSTEM_USER_ID,
            role=roles.EDITOR,
            is_admin=True,
        )
    )
    # The predefined property definitions, which migration 010 seeds into a
    # database that is upgraded rather than created from the models.
    await properties_service.ensure_definitions(seed)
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
    # `create_savepoint` makes the endpoint's commit/rollback act on a
    # savepoint, so the request's transaction behaves exactly as it does in
    # production while the outer transaction still rolls the test back. Without
    # it a test would silently keep writes that a real rollback discards.
    session = async_sessionmaker(
        bind=connection,
        expire_on_commit=False,
        join_transaction_mode="create_savepoint",
    )()

    try:
        yield session
    finally:
        await session.close()
        await transaction.rollback()
        await connection.close()


@pytest_asyncio.fixture
async def anon_client(db_session) -> AsyncClient:
    """An API client with no session — used for the auth endpoints themselves."""

    async def override_get_db():
        # Mirrors the real dependency, including rolling back when an endpoint
        # raises. Anything that must survive a rejection — an audit record, a
        # rate-limit counter — has to commit itself, and this is what proves it.
        try:
            yield db_session
        except Exception:
            await db_session.rollback()
            raise
        else:
            await db_session.commit()

    app.dependency_overrides[get_db] = override_get_db
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url=f"https://{TEST_HOST}") as ac:
        yield ac
    app.dependency_overrides.clear()


async def make_user(
    db_session,
    email: str = "kev@example.com",
    password: str = "correct horse battery",
    verified: bool = True,
    organization_id: uuid.UUID | None = SYSTEM_ORG_ID,
    role: str = roles.EDITOR,
    is_admin: bool = True,
) -> User:
    """A user with a password and a membership, without going through signup.

    Registration is exercised directly in the auth tests; everywhere else a
    user is just a precondition, and bcrypt-per-test is a cost worth avoiding.
    """
    user = User(
        id=uuid.uuid4(),
        email=email,
        password_hash=security.hash_password(password),
        display_name="Kev",
        email_verified_at=security.now() if verified else None,
    )
    db_session.add(user)
    await db_session.flush()

    if organization_id is not None:
        db_session.add(
            OrganizationMember(
                id=uuid.uuid4(),
                organization_id=organization_id,
                user_id=user.id,
                role=role,
                is_admin=is_admin,
            )
        )
        await db_session.flush()
    return user


DEFAULT_PASSWORD = "correct horse battery"


async def authenticate(
    client: AsyncClient, db_session, user: User, password: str = DEFAULT_PASSWORD
) -> None:
    """Give a client a live session by signing in for real.

    Going through the endpoint rather than minting cookies by hand means the
    client holds exactly what a browser would, set by the server with the same
    attributes — and it keeps every authenticated test honest about the login
    path still working.
    """
    response = await client.post(
        "/api/auth/login", json={"email": user.email, "password": password}
    )
    assert response.status_code == 200, response.text
    client.headers[settings.csrf_header_name] = response.json()["csrf_token"]


@pytest_asyncio.fixture
async def user(db_session) -> User:
    return await make_user(db_session)


@pytest_asyncio.fixture
async def client(anon_client, db_session, user) -> AsyncClient:
    """The default client: signed in as a verified user of the seeded org."""
    await authenticate(anon_client, db_session, user)
    return anon_client


async def publish_map(db_session, process_map) -> None:
    """Give a map a published snapshot, so viewers can see it at all.

    Roadmap 12's rule is that a never-published blueprint does not exist for
    viewers; tests about what a viewer may *do* with a map they can see call
    this first, so the refusal under test is the role, not the invisibility.
    """
    from app.services import snapshots as snapshots_service

    author = await make_user(db_session, email="publisher@example.com")
    attached = await db_session.get(ProcessMap, process_map.id)
    snapshot = await snapshots_service.create(db_session, attached, "Published", author)
    await snapshots_service.publish(db_session, attached, snapshot)


@pytest_asyncio.fixture
async def process_map(db_session, user) -> ProcessMap:
    """A saved, empty map owned by the seeded org and the signed-in user."""
    row = ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=user.id,
        name="Test Map",
        description="fixture",
    )
    db_session.add(row)
    await db_session.flush()
    # Detached so tests can read its id after an endpoint rolls back. A rollback
    # expires every instance in the session, and touching an expired attribute
    # from synchronous test code triggers IO where no greenlet is running.
    db_session.expunge(row)
    return row
