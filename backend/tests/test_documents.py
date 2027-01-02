"""Key documents: what steps do to them, and the register that gathers it."""
import pytest

from app.models import ProcessMap, roles
from tests.conftest import authenticate, make_user, publish_map, requires_db

pytestmark = requires_db


def _step(label, role=None, *documents, **more) -> dict:
    return {
        "label": label, "participant": role,
        "documents": [
            {"name": name, "action": action} for name, action in documents
        ],
        **more,
    }


async def _save(client, map_id, *steps, phase="Start up") -> dict:
    """Make these the steps of a process, in one phase."""
    version = (await client.get(f"/api/maps/{map_id}/discovery")).json()["version"]
    response = await client.put(
        f"/api/maps/{map_id}/discovery",
        json={"version": version, "milestones": [{"name": phase, "activities": list(steps)}]},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _steps_of(outline) -> list[dict]:
    return outline["milestones"][0]["activities"]


def _said(step) -> list[tuple[str, str]]:
    return [(said["name"], said["action"]) for said in step["documents"]]


async def _register(client, **params) -> dict:
    response = await client.get("/api/documents", params=params)
    assert response.status_code == 200, response.text
    return response.json()


async def _document(client, name) -> dict:
    found = (await _register(client))["documents"]
    return next(document for document in found if document["name"] == name)


# --------------------------------------------------------------- on a step


async def test_a_step_keeps_what_it_does_to_each_document(client, process_map):
    saved = await _save(
        client, process_map.id,
        _step("Write the brief", "PM", ("Project brief", "create"), ("Risk log", "update")),
    )

    (step,) = _steps_of(saved)
    assert _said(step) == [("Project brief", "create"), ("Risk log", "update")]
    assert all(said["document_id"] for said in step["documents"])


async def test_a_name_typed_twice_is_one_document(client, process_map):
    saved = await _save(
        client, process_map.id,
        _step("Write it", None, ("Project brief", "create")),
        _step("Sign it", None, ("project BRIEF", "approve"), ("Project brief", "approve")),
    )

    first, second = _steps_of(saved)
    assert _said(second) == [("Project brief", "approve")]
    assert first["documents"][0]["document_id"] == second["documents"][0]["document_id"]


async def test_a_save_that_does_not_mention_documents_keeps_them(client, process_map):
    saved = await _save(client, process_map.id, _step("Write it", None, ("Brief", "create")))
    (step,) = _steps_of(saved)
    del step["documents"]

    again = await _save(client, process_map.id, {**step, "label": "Draft it"})

    assert _said(_steps_of(again)[0]) == [("Brief", "create")]


async def test_an_empty_list_takes_them_off(client, process_map):
    saved = await _save(client, process_map.id, _step("Write it", None, ("Brief", "create")))

    again = await _save(client, process_map.id, {**_steps_of(saved)[0], "documents": []})

    assert _steps_of(again)[0]["documents"] == []


async def test_an_old_name_does_not_undo_a_rename(client, process_map):
    saved = await _save(client, process_map.id, _step("Write it", None, ("PID", "create")))
    (step,) = _steps_of(saved)
    document_id = step["documents"][0]["document_id"]
    renamed = await client.put(
        f"/api/catalogue/documents/{document_id}", json={"name": "Initiation document"}
    )
    assert renamed.status_code == 200

    step["documents"].append({"name": "Plan", "action": "use", "status": "  Draft "})
    again = await _save(client, process_map.id, step)

    (kept, added) = _steps_of(again)[0]["documents"]
    assert (kept["name"], kept["document_id"]) == ("Initiation document", document_id)
    assert added["status"] == "Draft"


async def test_an_id_that_is_not_a_document_falls_back_to_the_name(client, process_map):
    role = (await client.post("/api/catalogue/roles", json={"name": "PM"})).json()
    step = _step("Write it")
    step["documents"] = [{"document_id": role["id"], "name": "Brief", "action": "create"}]

    saved = await _save(client, process_map.id, step)

    (said,) = _steps_of(saved)[0]["documents"]
    assert said["name"] == "Brief"
    assert said["document_id"] != role["id"]


async def test_an_unknown_action_is_refused(client, process_map):
    response = await client.put(
        f"/api/maps/{process_map.id}/discovery",
        json={"version": 1, "unassigned": [_step("X", None, ("Brief", "burn"))]},
    )
    assert response.status_code == 422


# ------------------------------------------------------------- on the lists


async def test_the_list_counts_a_step_once_per_document(client, process_map):
    await _save(
        client, process_map.id,
        _step("Write and sign", None, ("Brief", "create"), ("Brief", "approve")),
    )

    (entry,) = (await client.get("/api/catalogue/documents")).json()
    assert [use["label"] for use in entry["uses"]] == ["Write and sign"]


async def test_a_document_in_use_cannot_be_taken_off_the_glossary(client, process_map):
    saved = await _save(client, process_map.id, _step("Write it", None, ("Brief", "create")))
    (step,) = _steps_of(saved)
    term = f"/api/glossary/{step['documents'][0]['document_id']}"

    assert (await client.delete(term)).status_code == 409

    await _save(client, process_map.id, {**step, "documents": []})
    assert (await client.delete(term)).status_code == 204


async def test_a_custom_property_cannot_take_the_documents_list(client):
    made = await client.post(
        "/api/property-definitions", json={"label": "Key documents", "value_type": "text"}
    )
    assert made.status_code == 201, made.text
    assert made.json()["key"] == "key_documents_2"


# ------------------------------------------------------- versions and copies


async def test_restoring_a_version_brings_its_documents_back(client, process_map):
    saved = await _save(client, process_map.id, _step("Write it", None, ("Brief", "create")))
    snapshot = (
        await client.post(f"/api/maps/{process_map.id}/snapshots", json={"name": "One"})
    ).json()
    await _save(client, process_map.id, {**_steps_of(saved)[0], "documents": []})

    restored = await client.post(
        f"/api/maps/{process_map.id}/snapshots/{snapshot['id']}/restore"
    )
    assert restored.status_code < 300, restored.text

    outline = (await client.get(f"/api/maps/{process_map.id}/discovery")).json()
    assert _said(_steps_of(outline)[0]) == [("Brief", "create")]


async def test_a_future_state_stands_in_for_the_process_it_replaces(client, process_map):
    saved = await _save(client, process_map.id, _step("Write it", None, ("Brief", "create")))
    future = (await client.post(f"/api/maps/{process_map.id}/future-state")).json()
    copied = (await client.get(f"/api/maps/{future['id']}/discovery")).json()
    assert _said(_steps_of(copied)[0]) == [("Brief", "create")]
    assert _steps_of(copied)[0]["id"] != _steps_of(saved)[0]["id"]

    now = await _register(client)
    proposed = await _register(client, map_id=future["id"])

    assert [step["map_id"] for step in now["steps"]] == [str(process_map.id)]
    assert [step["map_id"] for step in proposed["steps"]] == [future["id"]]


# ------------------------------------------------------------- the register


async def test_the_register_reads_steps_in_order_with_who_and_where(client, process_map):
    saved = await _save(
        client, process_map.id,
        _step(
            "Write it", "PM", ("Brief", "create"),
            children=[_step("Check it", "PMO", ("Brief", "review"))],
        ),
        _step("Sign it", "Sponsor", ("Brief", "approve")),
        _step("Have lunch", "PM"),
    )

    found = await _register(client)

    assert [(s["label"], s["role"], s["action"]) for s in found["steps"]] == [
        ("Write it", "PM", "create"),
        ("Check it", "PMO", "review"),
        ("Sign it", "Sponsor", "approve"),
    ]
    (phase,) = found["phases"]
    assert phase["name"] == "Start up"
    assert phase["id"] == saved["milestones"][0]["id"]
    assert {step["phase_id"] for step in found["steps"]} == {phase["id"]}
    assert found["can_edit"]


async def test_a_viewer_reads_what_is_published(client, db_session, process_map):
    saved = await _save(client, process_map.id, _step("Write it", "PM", ("Brief", "create")))
    await publish_map(db_session, process_map)
    await _save(
        client, process_map.id,
        {**_steps_of(saved)[0], "documents": [{"name": "Brief", "action": "destroy"}]},
    )
    editor_sees = await _register(client)
    asks_for_published = await _register(client, published=True)

    viewer = await make_user(db_session, email="viewer@example.com", role=roles.VIEWER, is_admin=False)
    await authenticate(client, db_session, viewer)
    viewer_sees = await _register(client)

    assert [s["action"] for s in editor_sees["steps"]] == ["destroy"]
    assert [s["action"] for s in asks_for_published["steps"]] == ["create"]
    assert [s["action"] for s in viewer_sees["steps"]] == ["create"]
    assert not viewer_sees["can_edit"]


async def test_another_organisations_map_is_not_read(client, db_session, user):
    from app.models import Organization

    other = Organization(name="Other", slug="other-documents")
    db_session.add(other)
    await db_session.flush()
    theirs = ProcessMap(name="Theirs", organization_id=other.id, created_by=user.id)
    db_session.add(theirs)
    await db_session.flush()

    response = await client.get("/api/documents", params={"map_id": str(theirs.id)})
    assert response.status_code == 404


# ------------------------------------------------------------- its settings


@pytest.fixture
async def brief(client) -> str:
    added = await client.post("/api/catalogue/documents", json={"name": "Brief"})
    return f"/api/documents/{added.json()['id']}"


async def test_settings_start_undecided_and_change_one_at_a_time(client, brief):
    fresh = await _document(client, "Brief")
    assert (fresh["needs_approval"], fresh["ending"], fresh["roles"]) == (
        False, "undecided", [],
    )

    await client.put(brief, json={"needs_approval": True, "keep_for": "7 years"})
    changed = await client.put(brief, json={"ending": "archive_then_destroy"})

    assert changed.json()["needs_approval"]
    assert changed.json()["keep_for"] == "7 years"
    assert changed.json()["ending"] == "archive_then_destroy"
    assert await _document(client, "Brief") == changed.json()


async def test_parts_given_by_hand_follow_a_renamed_role(client, brief):
    given = [
        {"role": "Sponsor", "part": "accountable"},
        {"role": "Finance", "part": "informed"},
    ]
    response = await client.put(brief, json={"roles": given})
    assert response.status_code == 200, response.text
    sponsor = next(
        role for role in (await client.get("/api/catalogue/roles")).json()
        if role["name"] == "Sponsor"
    )
    await client.put(f"/api/catalogue/roles/{sponsor['id']}", json={"name": "Executive"})

    assert (await _document(client, "Brief"))["roles"] == [
        {"role": "Executive", "part": "accountable"},
        {"role": "Finance", "part": "informed"},
    ]


@pytest.mark.parametrize(
    "refused",
    [
        {"template_url": "javascript:alert(1)"},
        {"ending": "shred"},
        {"roles": [{"role": "A", "part": "accountable"}, {"role": "B", "part": "accountable"}]},
        {"roles": [{"role": "A", "part": "consulted"}, {"role": "a", "part": "informed"}]},
    ],
)
async def test_settings_that_make_no_sense_are_refused(client, brief, refused):
    assert (await client.put(brief, json=refused)).status_code == 422


async def test_only_an_editor_changes_settings(client, db_session, brief):
    viewer = await make_user(db_session, email="viewer@example.com", role=roles.VIEWER, is_admin=False)
    await authenticate(client, db_session, viewer)
    assert (await client.put(brief, json={"needs_approval": True})).status_code == 403


async def test_a_system_is_not_a_document(client):
    system = (await client.post("/api/catalogue/systems", json={"name": "SAP"})).json()
    response = await client.put(f"/api/documents/{system['id']}", json={"keep_for": "x"})
    assert response.status_code == 404
