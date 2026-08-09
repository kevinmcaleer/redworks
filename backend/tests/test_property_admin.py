"""Property administration: an organisation shapes its own Details tab.

Custom Text/Number properties, and hiding predefined questions it never asks.
The check that matters throughout: what an admin does here changes what every
dialog in the organisation asks, and nothing an admin does destroys answers
unless it says so.
"""
import uuid

from sqlalchemy import select

from app.models import ElementPropertyValue, Node, node_kinds, properties
from tests.conftest import authenticate, make_user, requires_db

pytestmark = requires_db


async def _node(db_session, map_id) -> Node:
    row = Node(
        id=uuid.uuid4(),
        map_id=map_id,
        kind=node_kinds.ACTIVITY,
        subtype=node_kinds.NORMAL,
        label="Take the order",
        position_x=0,
        position_y=0,
    )
    db_session.add(row)
    await db_session.flush()
    return row


async def _definition_keys(client) -> list[str]:
    response = await client.get("/api/property-definitions")
    assert response.status_code == 200
    return [definition["key"] for definition in response.json()]


# ---------------------------------------------------------------- creating


async def test_a_custom_text_property_joins_the_details_tab(client):
    response = await client.post(
        "/api/property-definitions",
        json={
            "label": "Regulatory Impact",
            "value_type": "text",
            "help_text": "Which regulations this step touches.",
            "color": "#c05621",
        },
    )

    assert response.status_code == 201
    created = response.json()
    assert created["key"] == "regulatory_impact"
    assert created["group_name"] == "Custom"
    assert created["color"] == "#c05621"

    assert "regulatory_impact" in await _definition_keys(client)


async def test_a_custom_number_property_stores_numbers(
    client, db_session, process_map
):
    created = (
        await client.post(
            "/api/property-definitions",
            json={"label": "Headcount", "value_type": "number"},
        )
    ).json()
    node = await _node(db_session, process_map.id)

    saved = await client.put(
        f"/api/maps/{process_map.id}/details/node/{node.id}",
        json={"properties": {created["key"]: "12"}},
    )

    assert saved.status_code == 200
    assert saved.json()["properties"][created["key"]] == 12


async def test_two_properties_with_one_label_get_distinct_keys(client):
    first = await client.post(
        "/api/property-definitions", json={"label": "Priority", "value_type": "text"}
    )
    second = await client.post(
        "/api/property-definitions", json={"label": "Priority", "value_type": "text"}
    )

    assert first.json()["key"] == "priority"
    assert second.json()["key"] == "priority_2"


async def test_a_custom_key_cannot_shadow_a_predefined_one(client):
    response = await client.post(
        "/api/property-definitions", json={"label": "Participants", "value_type": "text"}
    )

    assert response.json()["key"] == "participants_2"


async def test_only_text_and_number_are_custom_types(client):
    response = await client.post(
        "/api/property-definitions", json={"label": "When", "value_type": "date"}
    )

    assert response.status_code == 422


async def test_creating_needs_an_administrator(anon_client, db_session):
    member = await make_user(db_session, email="member@example.com", is_admin=False)
    await authenticate(anon_client, db_session, member)

    response = await anon_client.post(
        "/api/property-definitions", json={"label": "Mine", "value_type": "text"}
    )

    assert response.status_code == 403


# ---------------------------------------------------------------- changing


async def test_a_custom_property_can_be_reshaped(client):
    created = (
        await client.post(
            "/api/property-definitions", json={"label": "Region", "value_type": "text"}
        )
    ).json()

    response = await client.put(
        f"/api/property-definitions/{created['id']}",
        json={"label": "Sales Region", "enumerated": True, "color": "#2b6cb0"},
    )

    assert response.status_code == 200
    changed = response.json()
    assert changed["label"] == "Sales Region"
    assert changed["enumerated"] is True
    # The key survives a relabel — answers hang off it.
    assert changed["key"] == "region"


async def test_a_number_property_cannot_be_enumerated(client):
    created = (
        await client.post(
            "/api/property-definitions", json={"label": "Count", "value_type": "number"}
        )
    ).json()

    response = await client.put(
        f"/api/property-definitions/{created['id']}", json={"enumerated": True}
    )

    assert response.json()["enumerated"] is False


async def test_the_predefined_set_cannot_be_redefined(client):
    definitions = (await client.get("/api/property-definitions")).json()
    participants = next(
        d for d in definitions if d["key"] == properties.PARTICIPANTS
    )

    response = await client.put(
        f"/api/property-definitions/{participants['id']}", json={"label": "People"}
    )

    assert response.status_code == 403


async def test_deleting_a_predefined_property_is_refused(client):
    definitions = (await client.get("/api/property-definitions")).json()
    cost = next(d for d in definitions if d["key"] == properties.COST)

    response = await client.delete(f"/api/property-definitions/{cost['id']}")

    assert response.status_code == 403


async def test_deleting_a_custom_property_takes_its_answers(
    client, db_session, process_map
):
    created = (
        await client.post(
            "/api/property-definitions", json={"label": "Doomed", "value_type": "text"}
        )
    ).json()
    node = await _node(db_session, process_map.id)
    await client.put(
        f"/api/maps/{process_map.id}/details/node/{node.id}",
        json={"properties": {created["key"]: "short-lived"}},
    )

    response = await client.delete(f"/api/property-definitions/{created['id']}")

    assert response.status_code == 204
    assert created["key"] not in await _definition_keys(client)
    details = await client.get(f"/api/maps/{process_map.id}/details/node/{node.id}")
    assert created["key"] not in details.json()["properties"]


# ------------------------------------------------------------------ hiding


async def test_hiding_a_predefined_property_removes_it_org_wide(client):
    definitions = (await client.get("/api/property-definitions")).json()
    suppliers = next(d for d in definitions if d["key"] == properties.SUPPLIERS)

    response = await client.put(
        f"/api/property-definitions/{suppliers['id']}", json={"hidden": True}
    )

    assert response.status_code == 200
    assert response.json()["hidden"] is True
    assert properties.SUPPLIERS not in await _definition_keys(client)


async def test_a_hidden_property_answers_nothing_but_forgets_nothing(
    client, db_session, process_map
):
    node = await _node(db_session, process_map.id)
    await client.put(
        f"/api/maps/{process_map.id}/details/node/{node.id}",
        json={"properties": {properties.SUPPLIERS: ["Acme"]}},
    )
    definitions = (await client.get("/api/property-definitions")).json()
    suppliers = next(d for d in definitions if d["key"] == properties.SUPPLIERS)

    await client.put(
        f"/api/property-definitions/{suppliers['id']}", json={"hidden": True}
    )
    hidden = await client.get(f"/api/maps/{process_map.id}/details/node/{node.id}")
    assert properties.SUPPLIERS not in hidden.json()["properties"]

    await client.put(
        f"/api/property-definitions/{suppliers['id']}", json={"hidden": False}
    )
    restored = await client.get(f"/api/maps/{process_map.id}/details/node/{node.id}")
    assert restored.json()["properties"][properties.SUPPLIERS] == ["Acme"]


async def test_the_admin_listing_still_shows_what_is_hidden(client):
    definitions = (await client.get("/api/property-definitions")).json()
    suppliers = next(d for d in definitions if d["key"] == properties.SUPPLIERS)
    await client.put(
        f"/api/property-definitions/{suppliers['id']}", json={"hidden": True}
    )

    everything = (await client.get("/api/property-definitions/all")).json()

    flags = {d["key"]: d["hidden"] for d in everything}
    assert flags[properties.SUPPLIERS] is True
    assert flags[properties.PARTICIPANTS] is False


async def test_writes_to_a_hidden_property_are_ignored(
    client, db_session, process_map
):
    """A dialog that no longer asks the question cannot smuggle an answer in."""
    node = await _node(db_session, process_map.id)
    definitions = (await client.get("/api/property-definitions")).json()
    suppliers = next(d for d in definitions if d["key"] == properties.SUPPLIERS)
    await client.put(
        f"/api/property-definitions/{suppliers['id']}", json={"hidden": True}
    )

    await client.put(
        f"/api/maps/{process_map.id}/details/node/{node.id}",
        json={"properties": {properties.SUPPLIERS: ["Smuggled"]}},
    )

    # Checked at the rows rather than through read_all, which would hide a
    # smuggled value exactly as it hides a legitimate one.
    stored = list(
        await db_session.scalars(
            select(ElementPropertyValue).where(
                ElementPropertyValue.target_id == node.id
            )
        )
    )
    assert stored == []
