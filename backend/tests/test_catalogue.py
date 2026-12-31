"""One list of systems and one of roles, per organisation."""
import uuid

import pytest

from app.models import Node, Organization, ProcessMap, Swimlane, node_kinds, properties, roles
from app.services import glossary as glossary_service
from app.services import properties as properties_service
from tests.conftest import SYSTEM_ORG_ID, authenticate, make_user, publish_map, requires_db

pytestmark = requires_db


async def _step(db_session, map_id, label="Run the forecast", **fields) -> Node:
    row = Node(
        id=uuid.uuid4(), map_id=map_id, kind=node_kinds.ACTIVITY,
        subtype=node_kinds.NORMAL, label=label, position_x=0, position_y=0, **fields,
    )
    db_session.add(row)
    await db_session.flush()
    return row


async def _use(db_session, node, *systems) -> None:
    await properties_service.write(
        db_session, properties.NODE, node.id,
        {properties.SYSTEMS: list(systems)}, SYSTEM_ORG_ID,
    )


async def _systems_of(db_session, node) -> list[str]:
    answers = await properties_service.read_all(
        db_session, properties.NODE, node.id, SYSTEM_ORG_ID
    )
    return answers.get(properties.SYSTEMS, [])


async def _add(client, name, kind="systems", **more) -> dict:
    response = await client.post(f"/api/catalogue/{kind}", json={"name": name, **more})
    assert response.status_code == 201, response.text
    return response.json()


async def _named(client, name, kind="systems") -> dict:
    entries = (await client.get(f"/api/catalogue/{kind}")).json()
    return next(entry for entry in entries if entry["name"] == name)


async def test_adding_the_same_system_twice_gives_one_entry(client):
    first = await _add(client, "SAP APO")
    again = await _add(client, "  sap apo ")

    assert again["id"] == first["id"]
    assert len((await client.get("/api/catalogue/systems")).json()) == 1


async def test_an_entry_says_whether_it_came_from_a_map(client):
    assert (await _add(client, "Excel", while_mapping=True))["added_while_mapping"]
    assert not (await _add(client, "Excel"))["added_while_mapping"]


async def test_a_viewer_may_add_a_system_but_not_change_one(anon_client, db_session):
    viewer = await make_user(db_session, role=roles.VIEWER, is_admin=False)
    await authenticate(anon_client, db_session, viewer)

    entry = await _add(anon_client, "SAP APO")
    refused = await anon_client.put(
        f"/api/catalogue/systems/{entry['id']}", json={"name": "Other"}
    )

    assert refused.status_code == 403


async def test_a_system_lists_the_steps_that_use_it(client, db_session, process_map):
    step = await _step(db_session, process_map.id)
    await _use(db_session, step, "SAP APO")

    assert (await _named(client, "SAP APO"))["uses"] == [
        {
            "map_id": str(process_map.id), "map_name": "Test Map",
            "node_id": str(step.id), "label": "Run the forecast",
        }
    ]


async def test_a_role_lists_the_steps_it_does(client, db_session, process_map):
    await _add(client, "Demand planner", kind="roles")
    await _step(db_session, process_map.id, participant="demand planner")

    assert len((await _named(client, "Demand planner", "roles"))["uses"]) == 1


async def test_a_viewer_is_not_shown_unpublished_steps(anon_client, db_session, process_map):
    step = await _step(db_session, process_map.id)
    await _use(db_session, step, "SAP APO")
    await publish_map(db_session, process_map)
    viewer = await make_user(
        db_session, email="v@example.com", role=roles.VIEWER, is_admin=False
    )
    await authenticate(anon_client, db_session, viewer)

    assert (await _named(anon_client, "SAP APO"))["uses"] == []


async def test_typing_an_alias_on_a_step_means_the_system(client, db_session, process_map):
    entry = await _add(client, "SAP APO")
    await client.put(f"/api/catalogue/systems/{entry['id']}", json={"aliases": ["APO", "apo "]})
    step = await _step(db_session, process_map.id)

    await _use(db_session, step, "apo", "SAP APO", "Excel")

    assert await _systems_of(db_session, step) == ["SAP APO", "Excel"]
    assert (await _named(client, "SAP APO"))["aliases"] == ["APO"]


async def test_renaming_a_system_renames_it_on_every_map(client, db_session, process_map):
    step = await _step(db_session, process_map.id)
    await _use(db_session, step, "SAP APO")
    entry = await _named(client, "SAP APO")

    response = await client.put(
        f"/api/catalogue/systems/{entry['id']}", json={"name": "SAP IBP"}
    )

    assert response.status_code == 200
    assert len(response.json()["uses"]) == 1
    assert await _systems_of(db_session, step) == ["SAP IBP"]
    renamed = await client.get(f"/api/maps/{process_map.id}")
    assert renamed.json()["version"] == process_map.version + 1


async def test_renaming_a_role_renames_its_steps_and_lanes(client, db_session, process_map):
    entry = await _add(client, "Planner", kind="roles")
    lane = Swimlane(id=uuid.uuid4(), map_id=process_map.id, name="Planner", order_index=0)
    db_session.add(lane)
    step = await _step(db_session, process_map.id, participant="Planner")

    await client.put(f"/api/catalogue/roles/{entry['id']}", json={"name": "Demand planner"})

    await db_session.refresh(step)
    await db_session.refresh(lane)
    assert (step.participant, lane.name) == ("Demand planner", "Demand planner")


async def test_renaming_a_role_leaves_other_organisations_alone(client, db_session, user):
    other = Organization(id=uuid.uuid4(), name="Other", slug="other")
    db_session.add(other)
    await db_session.flush()
    theirs = ProcessMap(
        id=uuid.uuid4(), organization_id=other.id, created_by=user.id, name="Theirs"
    )
    db_session.add(theirs)
    await db_session.flush()
    step = await _step(db_session, theirs.id, participant="Planner")
    entry = await _add(client, "Planner", kind="roles")

    await client.put(f"/api/catalogue/roles/{entry['id']}", json={"name": "Buyer"})

    await db_session.refresh(step)
    assert step.participant == "Planner"


@pytest.mark.parametrize("change", [{"name": "excel"}, {"aliases": ["Excel"]}])
async def test_two_entries_cannot_share_a_name(client, change):
    await _add(client, "Excel")
    entry = await _add(client, "SAP APO")

    response = await client.put(f"/api/catalogue/systems/{entry['id']}", json=change)

    assert response.status_code == 409


async def test_status_and_description_are_kept(client):
    entry = await _add(client, "SAP APO")

    await client.put(
        f"/api/catalogue/systems/{entry['id']}",
        json={"lifecycle": "being_replaced", "description": " Forecasting "},
    )

    saved = await _named(client, "SAP APO")
    assert (saved["lifecycle"], saved["description"]) == ("being_replaced", "Forecasting")


async def test_an_entry_is_only_reachable_through_its_own_list(client):
    entry = await _add(client, "SAP APO")

    response = await client.put(f"/api/catalogue/roles/{entry['id']}", json={"name": "X"})

    assert response.status_code == 404


async def test_lists_are_per_organisation(client, db_session):
    other = Organization(id=uuid.uuid4(), name="Other", slug="other")
    db_session.add(other)
    await db_session.flush()
    await glossary_service.capture(db_session, other.id, properties.SYSTEMS, "Oracle")

    assert (await client.get("/api/catalogue/systems")).json() == []
