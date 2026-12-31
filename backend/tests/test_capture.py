"""What the capture table adds to the outline: systems, branches, undo, problems."""
from sqlalchemy import select

from app.models import Edge, Node, node_kinds, roles
from app.services.flow import BRANCH
from tests.conftest import authenticate, make_user, publish_map, requires_db

pytestmark = requires_db


def _step(label, local_id=None, **more) -> dict:
    return {"label": label, "local_id": local_id or label, "children": [], **more}


async def _save(client, map_id, steps, version=None, **more) -> dict:
    if version is None:
        version = (await client.get(f"/api/maps/{map_id}")).json()["version"]
    response = await client.put(
        f"/api/maps/{map_id}/discovery",
        json={
            "version": version,
            "milestones": [{"name": "Plan", "local_id": "m", "activities": steps, **more}],
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _steps(outline) -> list[dict]:
    return outline["milestones"][0]["activities"]


async def _branches(db_session, map_id) -> list[Edge]:
    return list(
        await db_session.scalars(
            select(Edge).where(Edge.map_id == map_id, Edge.edge_type == BRANCH)
        )
    )


# ----------------------------------------------------------------- systems


async def test_systems_are_saved_with_the_step(client, process_map):
    await _save(client, process_map.id, [_step("Forecast", systems=["SAP APO", "Excel"])])

    outline = (await client.get(f"/api/maps/{process_map.id}/discovery")).json()

    assert _steps(outline)[0]["systems"] == ["SAP APO", "Excel"]
    names = [e["name"] for e in (await client.get("/api/catalogue/systems")).json()]
    assert names == ["Excel", "SAP APO"]


async def test_a_save_that_does_not_mention_systems_keeps_them(client, process_map):
    saved = _steps(await _save(client, process_map.id, [_step("Forecast", systems=["Excel"])]))

    again = await _save(client, process_map.id, [_step("Forecast", id=saved[0]["id"])])

    assert _steps(again)[0]["systems"] == ["Excel"]


async def test_systems_can_be_cleared(client, process_map):
    saved = _steps(await _save(client, process_map.id, [_step("Forecast", systems=["Excel"])]))

    again = await _save(
        client, process_map.id, [_step("Forecast", id=saved[0]["id"], systems=[])]
    )

    assert _steps(again)[0]["systems"] == []


async def test_a_viewer_sees_the_published_systems(anon_client, db_session, process_map):
    editor = await make_user(db_session, email="ed@example.com")
    await authenticate(anon_client, db_session, editor)
    await _save(anon_client, process_map.id, [_step("Forecast", systems=["Excel"])])
    await publish_map(db_session, process_map)
    viewer = await make_user(db_session, email="v@example.com", role=roles.VIEWER, is_admin=False)
    await authenticate(anon_client, db_session, viewer)

    outline = (await anon_client.get(f"/api/maps/{process_map.id}/discovery")).json()

    assert _steps(outline)[0]["systems"] == ["Excel"]
    assert outline["problems"] == {}


# ---------------------------------------------------------------- branches


def _decision(no_to="Hold review") -> list[dict]:
    return [
        _step("Hold review"),
        _step("Plan agreed?", data={"no_to": no_to}),
        _step("Release plan"),
    ]


async def test_a_no_route_may_name_a_step_as_new_as_itself(client, process_map):
    steps = _steps(await _save(client, process_map.id, _decision()))

    assert steps[1]["data"]["no_to"] == steps[0]["id"]


async def test_a_no_route_to_a_missing_step_is_forgotten(client, process_map):
    steps = _steps(await _save(client, process_map.id, _decision("nowhere")))

    assert "no_to" not in steps[1]["data"]


async def test_the_diagram_draws_the_no_route_and_keeps_it_current(
    client, db_session, process_map
):
    steps = _steps(await _save(client, process_map.id, _decision()))
    await client.post(f"/api/maps/{process_map.id}/diagram", json={})

    [branch] = await _branches(db_session, process_map.id)
    assert (str(branch.source_node_id), str(branch.target_node_id), branch.label) == (
        steps[1]["id"], steps[0]["id"], "No",
    )

    steps[1]["data"] = {"no_to": steps[2]["id"]}
    for step in steps:
        step["local_id"] = step["id"]
    outline = await _save(client, process_map.id, steps)
    [branch] = await _branches(db_session, process_map.id)
    assert str(branch.target_node_id) == steps[2]["id"]
    assert outline["hand_drawn"] is False


async def test_a_gateway_makes_the_diagram_hand_drawn(client, db_session, process_map):
    db_session.add(
        Node(
            map_id=process_map.id, kind=node_kinds.GATEWAY,
            subtype=node_kinds.EXCLUSIVE, position_x=0, position_y=0,
        )
    )
    await db_session.flush()

    outline = (await client.get(f"/api/maps/{process_map.id}/discovery")).json()

    assert outline["hand_drawn"] is True


# ---------------------------------------------------- undo and pain points


async def test_undoing_a_delete_brings_back_the_step_and_its_pain_points(
    client, process_map
):
    [step] = _steps(await _save(client, process_map.id, [_step("Clean history")]))
    added = await client.post(
        f"/api/maps/{process_map.id}/details/node/{step['id']}/problems",
        json={"title": "Fixed by hand", "severity": "high", "frequency": "constant"},
    )
    assert added.status_code == 201
    await _save(client, process_map.id, [])

    outline = await _save(client, process_map.id, [_step("Clean history", id=step["id"])])

    assert _steps(outline)[0]["id"] == step["id"]
    [problem] = outline["problems"][step["id"]]
    assert (problem["title"], problem["severity"]) == ("Fixed by hand", "high")


async def test_undoing_a_deleted_phase_brings_it_back(client, process_map):
    saved = (await _save(client, process_map.id, []))["milestones"][0]
    version = (await client.get(f"/api/maps/{process_map.id}")).json()["version"]
    await client.put(f"/api/maps/{process_map.id}/discovery", json={"version": version})

    outline = await _save(client, process_map.id, [], id=saved["id"])

    assert outline["milestones"][0]["id"] == saved["id"]


# ---------------------------------------------------------------- overview


async def test_the_overview_counts_steps_systems_and_open_pain_points(client, process_map):
    steps = _steps(
        await _save(
            client, process_map.id,
            [_step("Forecast", systems=["SAP APO"]), _step("Review", systems=["SAP APO"]), _step(" ")],
        )
    )
    url = f"/api/maps/{process_map.id}/details/node/{steps[0]['id']}/problems"
    await client.post(url, json={"title": "Slow", "severity": "low"})
    await client.post(url, json={"title": "Wrong", "severity": "critical"})
    fixed = (await client.post(url, json={"title": "Fixed", "severity": "high"})).json()
    await client.put(
        f"/api/maps/{process_map.id}/problems/{fixed['id']}", json={"status": "resolved"}
    )

    assert (await client.get("/api/maps/overview")).json() == [
        {
            "map_id": str(process_map.id), "steps": 2, "pain_points": 2, "severe": 1,
            "systems": ["SAP APO"],
        }
    ]


async def test_a_viewer_gets_no_overview(anon_client, db_session, process_map):
    viewer = await make_user(
        db_session, email="v@example.com", role=roles.VIEWER, is_admin=False
    )
    await authenticate(anon_client, db_session, viewer)

    assert (await anon_client.get("/api/maps/overview")).json() == []


# ---------------------------------------------- a diagram for what needs one


async def test_exporting_draws_the_diagram_without_disturbing_the_editor(
    client, process_map
):
    await _save(client, process_map.id, [_step("Forecast", participant="Planner")])
    before = (await client.get(f"/api/maps/{process_map.id}")).json()

    bpmn = await client.get(f"/api/maps/{process_map.id}/export/bpmn")

    after = (await client.get(f"/api/maps/{process_map.id}")).json()
    assert "sequenceFlow" in bpmn.text and "Planner" in bpmn.text
    assert before["diagram_generated_at"] is None
    assert after["diagram_generated_at"] is not None
    assert after["version"] == before["version"]


async def test_a_version_of_an_undrawn_process_includes_its_diagram(client, process_map):
    await _save(client, process_map.id, [_step("Forecast")])

    await client.post(f"/api/maps/{process_map.id}/snapshots", json={"name": "v1"})

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    assert len(canvas["edges"]) == 2
