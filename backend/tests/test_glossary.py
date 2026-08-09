"""The business glossary: captured on write, offered on the next write.

The loop under test is the one the feature is: type a term anywhere, and it is
a glossary entry; type in that field again, and the type-ahead offers it back.
"""
import uuid

from app.models import Node, Organization, node_kinds, properties
from app.models import glossary as vocabulary
from app.schemas.discovery import DiscoveryActivity, DiscoveryMilestone, DiscoverySave
from app.services import discovery as discovery_service
from app.services import glossary as service
from app.services import properties as properties_service
from tests.conftest import SYSTEM_ORG_ID, authenticate, make_user, requires_db

pytestmark = requires_db


async def _node(db_session, map_id, participant=None) -> Node:
    row = Node(
        id=uuid.uuid4(),
        map_id=map_id,
        kind=node_kinds.ACTIVITY,
        subtype=node_kinds.NORMAL,
        label="Take the order",
        participant=participant,
        position_x=0,
        position_y=0,
    )
    db_session.add(row)
    await db_session.flush()
    return row


# ------------------------------------------------------------------ capture


async def test_a_typed_value_becomes_a_glossary_entry(db_session, process_map):
    node = await _node(db_session, process_map.id)

    await properties_service.write(
        db_session,
        properties.NODE,
        node.id,
        {properties.SYSTEMS: ["Salesforce"]},
        SYSTEM_ORG_ID,
    )

    term = await service.find(db_session, SYSTEM_ORG_ID, properties.SYSTEMS, "Salesforce")
    assert term is not None
    assert term.visibility_status == vocabulary.WHEN_USED


async def test_retyping_in_another_case_finds_the_same_entry(db_session, process_map):
    """"Finance Dept" and "finance dept" becoming one entry is the point."""
    first = await service.capture(db_session, SYSTEM_ORG_ID, "systems", "Finance Dept")
    again = await service.capture(db_session, SYSTEM_ORG_ID, "systems", "FINANCE DEPT")

    assert again.id == first.id
    assert again.value == "Finance Dept"


async def test_the_answer_is_linked_to_the_term_it_created(db_session, process_map):
    node = await _node(db_session, process_map.id)

    await properties_service.write(
        db_session, properties.NODE, node.id, {properties.INPUTS: ["Order form"]},
        SYSTEM_ORG_ID,
    )

    term = await service.find(db_session, SYSTEM_ORG_ID, properties.INPUTS, "Order form")
    counts = await service.used_counts(db_session, SYSTEM_ORG_ID, [term])
    assert counts[term.id] == 1


async def test_numbers_are_measurements_not_vocabulary(db_session, process_map):
    node = await _node(db_session, process_map.id)

    await properties_service.write(
        db_session, properties.NODE, node.id, {properties.COST: 42}, SYSTEM_ORG_ID
    )

    assert await service.browse(db_session, SYSTEM_ORG_ID) == []


async def test_typing_a_participant_creates_a_glossary_entry(db_session, process_map):
    node = await _node(db_session, process_map.id)

    await properties_service.write(
        db_session,
        properties.NODE,
        node.id,
        {properties.PARTICIPANTS: ["Warehouse"]},
        SYSTEM_ORG_ID,
    )

    assert (
        await service.find(db_session, SYSTEM_ORG_ID, properties.PARTICIPANTS, "Warehouse")
        is not None
    )


async def test_participants_typed_into_the_outline_are_captured_too(
    db_session, process_map
):
    """The discovery map is where most participants are first said."""
    payload = DiscoverySave(
        version=process_map.version,
        milestones=[
            DiscoveryMilestone(
                local_id="m1",
                name="Ordering",
                activities=[
                    DiscoveryActivity(
                        local_id="a1", label="Pick stock", participant="Warehouse Team"
                    )
                ],
            )
        ],
        unassigned=[],
    )

    await discovery_service.save_discovery(db_session, process_map.id, payload)

    assert (
        await service.find(
            db_session, SYSTEM_ORG_ID, properties.PARTICIPANTS, "warehouse team"
        )
        is not None
    )


# ------------------------------------------------------------------ suggest


async def test_preferred_terms_sort_first(db_session):
    await service.create(
        db_session, SYSTEM_ORG_ID, "systems", "Zuora",
        visibility_status=vocabulary.PREFERRED,
    )
    await service.create(
        db_session, SYSTEM_ORG_ID, "systems", "Airtable",
        visibility_status=vocabulary.ALWAYS,
    )

    offered = await service.suggest(db_session, SYSTEM_ORG_ID, "systems")

    assert [term.value for term in offered] == ["Zuora", "Airtable"]


async def test_an_unused_when_used_term_is_not_offered(db_session):
    await service.create(
        db_session, SYSTEM_ORG_ID, "systems", "Retired System",
        visibility_status=vocabulary.WHEN_USED,
    )

    assert await service.suggest(db_session, SYSTEM_ORG_ID, "systems") == []


async def test_a_captured_term_is_offered_back(db_session, process_map):
    node = await _node(db_session, process_map.id)
    await properties_service.write(
        db_session, properties.NODE, node.id, {properties.SYSTEMS: ["Salesforce"]},
        SYSTEM_ORG_ID,
    )

    offered = await service.suggest(db_session, SYSTEM_ORG_ID, "systems", "sales")

    assert [term.value for term in offered] == ["Salesforce"]


async def test_suggestions_match_anywhere_in_the_term(db_session):
    await service.create(db_session, SYSTEM_ORG_ID, "systems", "The Old Spreadsheet")

    offered = await service.suggest(db_session, SYSTEM_ORG_ID, "systems", "spread")

    assert [term.value for term in offered] == ["The Old Spreadsheet"]


async def test_suggestions_stay_inside_their_category(db_session):
    await service.create(db_session, SYSTEM_ORG_ID, "systems", "Salesforce")

    assert await service.suggest(db_session, SYSTEM_ORG_ID, "customers", "sales") == []


# --------------------------------------------------------------- enumerated


async def _enumerated_property(db_session):
    definition = await properties_service.create_custom(
        db_session,
        SYSTEM_ORG_ID,
        label="Region",
        value_type=properties.TEXT,
        enumerated=True,
    )
    await service.create(db_session, SYSTEM_ORG_ID, definition.key, "EMEA")
    await service.create(db_session, SYSTEM_ORG_ID, definition.key, "APAC")
    return definition


async def test_an_enumerated_property_accepts_a_defined_value(db_session, process_map):
    definition = await _enumerated_property(db_session)
    node = await _node(db_session, process_map.id)

    await properties_service.write(
        db_session, properties.NODE, node.id, {definition.key: "EMEA"}, SYSTEM_ORG_ID
    )

    answers = await properties_service.read_all(
        db_session, properties.NODE, node.id, SYSTEM_ORG_ID
    )
    assert answers[definition.key] == "EMEA"


async def test_an_enumerated_property_rejects_an_out_of_set_value(
    db_session, process_map
):
    definition = await _enumerated_property(db_session)
    node = await _node(db_session, process_map.id)

    try:
        await properties_service.write(
            db_session, properties.NODE, node.id, {definition.key: "Mars"},
            SYSTEM_ORG_ID,
        )
        raise AssertionError("An out-of-set value was accepted")
    except properties_service.NotInGlossary:
        pass

    assert (
        await service.find(db_session, SYSTEM_ORG_ID, definition.key, "Mars") is None
    )


async def test_a_rejected_answer_leaves_the_previous_one_standing(
    db_session, process_map
):
    """The refusal happens before the delete, or a typo would erase the answer."""
    definition = await _enumerated_property(db_session)
    node = await _node(db_session, process_map.id)
    await properties_service.write(
        db_session, properties.NODE, node.id, {definition.key: "APAC"}, SYSTEM_ORG_ID
    )

    try:
        await properties_service.write(
            db_session, properties.NODE, node.id, {definition.key: "Mars"},
            SYSTEM_ORG_ID,
        )
    except properties_service.NotInGlossary:
        pass

    answers = await properties_service.read_all(
        db_session, properties.NODE, node.id, SYSTEM_ORG_ID
    )
    assert answers[definition.key] == "APAC"


# ---------------------------------------------------------------- the API


async def test_browsing_shows_terms_with_their_usage(client, db_session, process_map):
    node = await _node(db_session, process_map.id)
    await properties_service.write(
        db_session, properties.NODE, node.id, {properties.SYSTEMS: ["SAP"]},
        SYSTEM_ORG_ID,
    )

    response = await client.get("/api/glossary")

    assert response.status_code == 200
    (term,) = response.json()
    assert term["category"] == properties.SYSTEMS
    assert term["value"] == "SAP"
    assert term["used_count"] == 1


async def test_the_suggest_endpoint_marks_preferred_terms(client, db_session):
    await service.create(
        db_session, SYSTEM_ORG_ID, "systems", "Zuora",
        visibility_status=vocabulary.PREFERRED,
    )

    response = await client.get("/api/glossary/suggest?category=systems&q=zu")

    assert response.status_code == 200
    assert response.json() == [
        {"value": "Zuora", "description": None, "preferred": True}
    ]


async def test_an_admin_adds_a_term_ahead_of_use(client):
    response = await client.post(
        "/api/glossary",
        json={"category": "systems", "value": "Workday", "visibility_status": "always"},
    )

    assert response.status_code == 201
    assert response.json()["value"] == "Workday"


async def test_adding_a_duplicate_term_is_refused(client):
    await client.post("/api/glossary", json={"category": "systems", "value": "SAP"})

    response = await client.post(
        "/api/glossary", json={"category": "systems", "value": "sap"}
    )

    assert response.status_code == 409


async def test_curation_needs_an_administrator(anon_client, db_session):
    member = await make_user(
        db_session, email="member@example.com", is_admin=False
    )
    await authenticate(anon_client, db_session, member)

    response = await anon_client.post(
        "/api/glossary", json={"category": "systems", "value": "SAP"}
    )

    assert response.status_code == 403


async def test_reading_does_not_need_an_administrator(anon_client, db_session):
    member = await make_user(
        db_session, email="member@example.com", is_admin=False
    )
    await authenticate(anon_client, db_session, member)

    assert (await anon_client.get("/api/glossary")).status_code == 200


async def test_a_description_and_visibility_can_be_curated(client, db_session):
    term = await service.create(db_session, SYSTEM_ORG_ID, "systems", "SAP")

    response = await client.put(
        f"/api/glossary/{term.id}",
        json={"description": "The ERP", "visibility_status": "preferred"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["description"] == "The ERP"
    assert body["visibility_status"] == "preferred"


async def test_removing_a_term_keeps_the_answers_that_were_it(
    client, db_session, process_map
):
    node = await _node(db_session, process_map.id)
    await properties_service.write(
        db_session, properties.NODE, node.id, {properties.SYSTEMS: ["SAP"]},
        SYSTEM_ORG_ID,
    )
    term = await service.find(db_session, SYSTEM_ORG_ID, properties.SYSTEMS, "SAP")

    response = await client.delete(f"/api/glossary/{term.id}")

    assert response.status_code == 204
    answers = await properties_service.read_all(
        db_session, properties.NODE, node.id, SYSTEM_ORG_ID
    )
    assert answers[properties.SYSTEMS] == ["SAP"]


async def test_another_organizations_terms_are_invisible(client, db_session):
    other_org = Organization(id=uuid.uuid4(), name="Elsewhere", slug="elsewhere")
    db_session.add(other_org)
    await db_session.flush()
    await service.create(db_session, other_org.id, "systems", "Their System")

    response = await client.get("/api/glossary")

    assert response.json() == []
