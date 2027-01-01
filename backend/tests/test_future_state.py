"""A future state: a copy that remembers what each part of it came from."""
import uuid

import pytest

from app.models import ProcessMap, roles
from tests.conftest import authenticate, make_user, publish_map, requires_db

pytestmark = requires_db


@pytest.fixture
def outline() -> dict:
    return {
        "version": 1,
        "milestones": [
            {
                "local_id": "p",
                "name": "Forecast",
                "activities": [
                    {"local_id": "a", "label": "Clean history", "systems": ["Excel"]},
                    {
                        "local_id": "b",
                        "label": "Is it complete?",
                        "participant": "Planner",
                        "data": {"no_to": "a"},
                    },
                ],
            }
        ],
    }


async def _save(client, process_map, outline) -> dict:
    saved = await client.put(f"/api/maps/{process_map.id}/discovery", json=outline)
    assert saved.status_code == 200, saved.text
    return saved.json()


async def _propose(client, map_id) -> dict:
    made = await client.post(f"/api/maps/{map_id}/future-state")
    assert made.status_code == 201, made.text
    return made.json()


async def _steps(client, map_id) -> tuple[list[dict], dict]:
    read = (await client.get(f"/api/maps/{map_id}/discovery")).json()
    return read["milestones"][0]["activities"], read["problems"]


async def test_a_future_state_starts_as_the_process_is(client, process_map, outline):
    saved = await _save(client, process_map, outline)

    future = await _propose(client, process_map.id)

    assert future["current_state_id"] == str(process_map.id)
    assert future["name"] == f"{process_map.name} (future state)"
    (clean, check), _ = await _steps(client, future["id"])
    assert (clean["label"], clean["systems"]) == ("Clean history", ["Excel"])
    assert check["participant"] == "Planner"
    assert clean["data"]["copied_from"] == saved["activity_ids"]["a"]
    # The "no" goes to the copy's own step rather than back to the original's.
    assert check["data"]["no_to"] == clean["id"] != saved["activity_ids"]["a"]


async def test_an_exception_path_goes_to_the_copys_own_steps(
    client, process_map, outline
):
    outline["milestones"][0]["activities"] += [
        {"local_id": "c", "label": "Chase", "data": {"exception": True, "then_to": "a"}},
        {"local_id": "d", "label": "Stop", "data": {"exception": True, "then_to": "end"}},
    ]
    await _save(client, process_map, outline)

    steps, _ = await _steps(client, (await _propose(client, process_map.id))["id"])

    assert steps[2]["data"]["then_to"] == steps[0]["id"]
    assert steps[3]["data"]["then_to"] == "end"


async def test_pain_points_come_along_and_say_where_from(client, process_map, outline):
    saved = await _save(client, process_map, outline)
    step, phase = saved["activity_ids"]["a"], saved["milestone_ids"]["p"]
    base = f"/api/maps/{process_map.id}/details"
    pain = (
        await client.post(
            f"{base}/node/{step}/problems",
            json={"title": "By hand", "severity": "high", "frequency": "constant"},
        )
    ).json()
    await client.post(f"{base}/milestone/{phase}/problems", json={"title": "Slow"})
    await client.post(f"{base}/map/{process_map.id}/problems", json={"title": "Late"})

    future = await _propose(client, process_map.id)

    (clean, _), problems = await _steps(client, future["id"])
    (copied,) = problems[clean["id"]]
    assert copied["copied_from_id"] == pain["id"] != copied["id"]
    assert (copied["title"], copied["severity"]) == ("By hand", "high")

    # Resolving it in the proposal says nothing about today.
    await client.put(
        f"/api/maps/{future['id']}/problems/{copied['id']}", json={"status": "resolved"}
    )
    _, before = await _steps(client, process_map.id)
    assert before[step][0]["status"] != "resolved"

    copy = f"/api/maps/{future['id']}"
    phase_id = (await client.get(f"{copy}/discovery")).json()["milestones"][0]["id"]
    on_phase = (await client.get(f"{copy}/details/milestone/{phase_id}")).json()
    on_map = (await client.get(f"{copy}/details/map/{future['id']}")).json()
    assert [entry["title"] for entry in on_phase["problems"]] == ["Slow"]
    assert [entry["title"] for entry in on_map["problems"]] == ["Late"]


async def test_the_link_survives_editing_the_future_state(client, process_map, outline):
    saved = await _save(client, process_map, outline)
    future = await _propose(client, process_map.id)
    read = (await client.get(f"/api/maps/{future['id']}/discovery")).json()
    read["milestones"][0]["activities"][0]["label"] = "Load history"

    await _save(client, ProcessMap(id=uuid.UUID(future["id"])), read)

    (clean, _), _ = await _steps(client, future["id"])
    assert clean["label"] == "Load history"
    assert clean["data"]["copied_from"] == saved["activity_ids"]["a"]


async def test_a_process_has_one_future_state(client, process_map):
    future = await _propose(client, process_map.id)

    again = await client.post(f"/api/maps/{process_map.id}/future-state")
    onwards = await client.post(f"/api/maps/{future['id']}/future-state")

    assert again.status_code == onwards.status_code == 409


async def test_a_decision_has_no_future_state(client):
    decision = await client.post(
        "/api/maps", json={"name": "Credit check", "artifact_type": "decision"}
    )
    refused = await client.post(f"/api/maps/{decision.json()['id']}/future-state")
    assert refused.status_code == 422


async def test_each_half_leads_to_the_other(client, process_map):
    path = f"/api/maps/{process_map.id}/states"
    alone = (await client.get(path)).json()
    assert alone["current"]["id"] == str(process_map.id)
    assert alone["future"] is None

    future = await _propose(client, process_map.id)

    both = (await client.get(path)).json()
    assert both["future"] == {"id": future["id"], "name": future["name"]}
    assert (await client.get(f"/api/maps/{future['id']}/states")).json() == both


async def test_a_future_state_outlives_the_process_it_came_from(
    client, process_map, outline
):
    saved = await _save(client, process_map, outline)
    await client.post(
        f"/api/maps/{process_map.id}/details/node/{saved['activity_ids']['a']}/problems",
        json={"title": "By hand"},
    )
    future = await _propose(client, process_map.id)

    gone = await client.delete(f"/api/maps/{process_map.id}")

    assert gone.status_code == 204
    states = (await client.get(f"/api/maps/{future['id']}/states")).json()
    assert (states["current"]["id"], states["future"]) == (future["id"], None)
    (clean, _), problems = await _steps(client, future["id"])
    assert problems[clean["id"]][0]["title"] == "By hand"


async def test_a_viewer_is_not_told_of_an_unpublished_future_state(
    anon_client, db_session, process_map
):
    db_session.add(
        ProcessMap(
            organization_id=process_map.organization_id,
            created_by=process_map.created_by,
            name="What we want",
            current_state_id=process_map.id,
        )
    )
    await publish_map(db_session, process_map)
    viewer = await make_user(
        db_session, email="v@example.com", role=roles.VIEWER, is_admin=False
    )
    await authenticate(anon_client, db_session, viewer)

    states = (await anon_client.get(f"/api/maps/{process_map.id}/states")).json()

    assert states["current"]["id"] == str(process_map.id)
    assert states["future"] is None
    refused = await anon_client.post(f"/api/maps/{process_map.id}/future-state")
    assert refused.status_code == 403
