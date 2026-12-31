"""The lanes of the process map, in the order somebody dragged them into."""
from sqlalchemy import select

from app.models import Swimlane
from app.services import generation
from tests.conftest import requires_db

pytestmark = requires_db

ORDER = ["Manager", "", "Planner"]


async def _save(client, map_id, version=1, **more) -> dict:
    steps = [
        {"local_id": "a", "label": "Forecast", "participant": "Planner"},
        {"local_id": "b", "label": "Agree", "participant": "Manager"},
        {"local_id": "c", "label": "Send"},
    ]
    saved = await client.put(
        f"/api/maps/{map_id}/discovery",
        json={
            "version": version,
            "milestones": [{"name": "Plan", "activities": steps}],
            **more,
        },
    )
    assert saved.status_code == 200, saved.text
    return saved.json()


async def _order(client, map_id, query="") -> list[str]:
    return (await client.get(f"/api/maps/{map_id}/discovery{query}")).json()["lane_order"]


async def test_the_order_is_kept_and_a_save_may_leave_it_out(client, process_map):
    assert await _order(client, process_map.id) == []
    saved = await _save(client, process_map.id, lane_order=ORDER)
    assert saved["lane_order"] == ORDER

    await _save(client, process_map.id, version=saved["version"])

    assert await _order(client, process_map.id) == ORDER


async def test_a_version_keeps_its_own_order(client, process_map):
    saved = await _save(client, process_map.id, lane_order=ORDER)
    base = f"/api/maps/{process_map.id}/snapshots"
    version = (await client.post(base, json={"name": "v1"})).json()
    await client.post(f"{base}/{version['id']}/publish")
    now = (await client.get(f"/api/maps/{process_map.id}/discovery")).json()["version"]
    assert now >= saved["version"]
    await _save(client, process_map.id, version=now, lane_order=["Planner"])

    assert await _order(client, process_map.id, "?published=true") == ORDER
    restored = await client.post(f"{base}/{version['id']}/restore")
    assert restored.is_success, restored.text
    assert await _order(client, process_map.id) == ORDER


async def test_a_future_state_starts_with_the_same_order(client, process_map):
    await _save(client, process_map.id, lane_order=ORDER)
    future = (await client.post(f"/api/maps/{process_map.id}/future-state")).json()
    assert await _order(client, future["id"]) == ORDER


async def test_renaming_a_role_keeps_its_lane_in_place(client, process_map):
    await _save(client, process_map.id, lane_order=ORDER)
    roles = (await client.get("/api/catalogue/roles")).json()
    planner = next(role for role in roles if role["name"] == "Planner")

    renamed = await client.put(
        f"/api/catalogue/roles/{planner['id']}", json={"name": "Demand planner"}
    )

    assert renamed.is_success, renamed.text
    assert await _order(client, process_map.id) == ["Manager", "", "Demand planner"]


async def test_the_detailed_diagram_is_drawn_in_that_order(
    client, db_session, process_map
):
    await _save(client, process_map.id, lane_order=["Manager"])
    drawn = await client.post(f"/api/maps/{process_map.id}/diagram", json={})
    assert drawn.is_success, drawn.text

    names = await db_session.scalars(
        select(Swimlane.name)
        .where(Swimlane.map_id == process_map.id)
        .order_by(Swimlane.order_index)
    )
    assert list(names) == ["Manager", "Planner", generation.UNASSIGNED_LANE]
