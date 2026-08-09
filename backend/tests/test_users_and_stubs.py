"""Current-user endpoints, and the routers deferred to later roadmap chunks."""
import pytest

from app.api.deps import SYSTEM_USER_ID
from app.main import app
from tests.conftest import requires_db


@requires_db
async def test_read_current_user_returns_the_signed_in_user(client, user):
    response = await client.get("/api/users/me")

    assert response.status_code == 200
    body = response.json()
    assert body["id"] == str(user.id)
    assert body["email"] == user.email
    assert body["is_active"] is True


@requires_db
async def test_users_me_requires_a_session(anon_client):
    response = await anon_client.get("/api/users/me")

    assert response.status_code == 401


@requires_db
async def test_update_current_user(client):
    response = await client.put(
        "/api/users/me", json={"display_name": "Kevin"}
    )

    assert response.status_code == 200
    assert response.json()["display_name"] == "Kevin"


@requires_db
async def test_update_current_user_rejects_overlong_name(client):
    response = await client.put("/api/users/me", json={"display_name": "x" * 300})

    assert response.status_code == 422


def _declared_routes() -> list[tuple[str, str]]:
    """Every declared endpoint, as (METHOD, path).

    Read from the OpenAPI schema rather than by walking ``app.routes``.
    FastAPI 0.141 stopped flattening included routers into that list, so the
    walk this replaces started returning nothing — and the guards below then
    passed by finding nothing, which is worse than failing.
    """
    return sorted(
        (method.upper(), path)
        for path, operations in app.openapi()["paths"].items()
        for method in operations
    )


def test_the_route_walk_sees_implemented_endpoints():
    """Everything below is vacuous if the walk finds nothing."""
    assert ("GET", "/api/maps") in _declared_routes()


def test_nothing_is_deferred_any_more():
    """Teams were the last stubbed router; Roadmap 14 (#34) made them groups.

    Every declared endpoint is now real. Should a future chunk stub something
    again, this test is where that decision has to be written down.
    """
    assert ("GET", "/api/teams") in _declared_routes()


@requires_db
async def test_groups_answer_for_real_rather_than_501(client):
    """The old stub contract, inverted: teams are the org's user groups now."""
    response = await client.get("/api/teams")

    assert response.status_code == 200
    assert response.json() == []


@requires_db
async def test_health_check(client):
    response = await client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "healthy"}
