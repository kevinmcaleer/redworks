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


def _deferred_routes() -> list[tuple[str, str]]:
    """Every route belonging to a router that is not implemented yet.

    Auth left this list in Roadmap 03 (#23); organizations and teams follow in
    Roadmap 04 (#24).
    """
    prefixes = ("/api/organizations", "/api/teams")
    routes = []
    for route in app.routes:
        if not hasattr(route, "methods"):
            continue
        if route.path.startswith(prefixes):
            method = sorted(route.methods - {"HEAD", "OPTIONS"})[0]
            routes.append((method, route.path))
    return sorted(routes)


def test_deferred_routers_are_all_declared():
    """Guard the count so a future chunk cannot silently drop endpoints."""
    assert len(_deferred_routes()) == 16


def test_auth_routes_are_no_longer_deferred():
    """Auth was implemented in #23; nothing under /api/auth may return 501."""
    auth_paths = [
        route.path
        for route in app.routes
        if hasattr(route, "methods") and route.path.startswith("/api/auth")
    ]

    assert len(auth_paths) >= 9
    assert not any(path.startswith("/api/auth") for _, path in _deferred_routes())


@requires_db
@pytest.mark.parametrize("method,path", _deferred_routes())
async def test_deferred_endpoint_returns_501_not_a_null_200(client, method, path):
    """A `pass` body would serialise as HTTP 200 with a null body.

    Returning 501 is what stops Roadmap 02 from being built against endpoints
    that only look like they work.
    """
    concrete = (
        path.replace("{org_id}", "00000000-0000-0000-0000-000000000001")
        .replace("{team_id}", "00000000-0000-0000-0000-000000000001")
        .replace("{user_id}", str(SYSTEM_USER_ID))
    )

    response = await client.request(method, concrete, json={})

    assert response.status_code == 501, f"{method} {concrete} -> {response.status_code}"
    assert response.json()["detail"].startswith("Not implemented until Roadmap")


@requires_db
async def test_health_check(client):
    response = await client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "healthy"}
