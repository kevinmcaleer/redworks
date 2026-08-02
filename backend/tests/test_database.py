"""The session dependency's transaction contract (issue #11).

Endpoints do not manage transactions, so `get_db` committing on success and
rolling back on failure is what makes a raised HTTPException leave no trace.
These tests exercise the real dependency rather than the test override.
"""
import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select

import app.database as database
from app.api.deps import SYSTEM_ORG_ID, SYSTEM_USER_ID, get_current_user
from app.models import ProcessMap, User
from tests.conftest import requires_db

pytestmark = requires_db


@pytest.fixture
def real_session_factory(test_engine, monkeypatch):
    """Point `get_db` at the test database instead of the app's engine."""
    from sqlalchemy.ext.asyncio import async_sessionmaker

    factory = async_sessionmaker(bind=test_engine, expire_on_commit=False)
    monkeypatch.setattr(database, "async_session", factory)
    return factory


def _new_map(name: str) -> ProcessMap:
    return ProcessMap(
        id=uuid.uuid4(),
        organization_id=SYSTEM_ORG_ID,
        created_by=SYSTEM_USER_ID,
        name=name,
    )


async def _count(session, name: str) -> int:
    return await session.scalar(
        select(func.count()).select_from(ProcessMap).where(ProcessMap.name == name)
    )


async def test_get_db_commits_on_success(real_session_factory):
    generator = database.get_db()
    session = await anext(generator)
    session.add(_new_map("committed-map"))
    with pytest.raises(StopAsyncIteration):
        await anext(generator)

    async with real_session_factory() as check:
        assert await _count(check, "committed-map") == 1
        await check.execute(
            ProcessMap.__table__.delete().where(ProcessMap.name == "committed-map")
        )
        await check.commit()


async def test_get_db_rolls_back_when_the_endpoint_raises(real_session_factory):
    generator = database.get_db()
    session = await anext(generator)
    session.add(_new_map("doomed-map"))
    await session.flush()

    with pytest.raises(HTTPException):
        await generator.athrow(HTTPException(status_code=409, detail="stale"))

    async with real_session_factory() as check:
        assert await _count(check, "doomed-map") == 0, (
            "a raising endpoint must leave nothing behind"
        )


async def test_get_current_user_errors_when_the_seed_is_missing(db_session):
    """Migration 002 seeds the system user; a database without it should say so
    rather than fail obscurely later."""
    user = await db_session.get(User, SYSTEM_USER_ID)
    await db_session.delete(user)
    await db_session.flush()

    with pytest.raises(HTTPException) as exc:
        await get_current_user(db=db_session)

    assert exc.value.status_code == 500
    assert "alembic upgrade head" in exc.value.detail
