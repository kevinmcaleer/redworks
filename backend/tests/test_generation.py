"""Create Diagram: an outline becoming a diagram.

What these pin down is that generation is a *reading* of the outline — lanes,
flow order and columns all follow from what was already captured — and that
regenerating does not destroy the things the outline is the source of.
"""
import uuid

from sqlalchemy import select

from app.models import Edge, Node, Swimlane, node_kinds
from tests.conftest import requires_db

pytestmark = requires_db


def activity(label: str, participant: str | None = None, children=None) -> dict:
    return {
        "label": label,
        "participant": participant,
        "children": children or [],
    }


async def capture(client, map_id, version: int, milestones) -> dict:
    response = await client.put(
        f"/api/maps/{map_id}/discovery",
        json={"version": version, "milestones": milestones, "unassigned": []},
    )
    assert response.status_code == 200, response.text
    return response.json()


async def generate(client, map_id):
    return await client.post(f"/api/maps/{map_id}/diagram")


async def canvas_of(client, map_id) -> dict:
    return (await client.get(f"/api/maps/{map_id}/canvas")).json()


def flow_labels(canvas: dict) -> list[str]:
    """The chain from Start to End, walked rather than read off the edge list.

    Edges come back in row order, which for a set created in one transaction is
    whatever Postgres feels like. A flow is a path, so following it is the only
    way to assert it.
    """
    labels = {n["id"]: n["label"] for n in canvas["nodes"]}
    successor = {e["source_node_id"]: e["target_node_id"] for e in canvas["edges"]}
    start = next(
        n["id"] for n in canvas["nodes"] if n["subtype"] == "start_normal"
    )

    chain, current = [labels[start]], start
    while current in successor:
        current = successor[current]
        chain.append(labels[current])
    return chain


TWO_PARTICIPANTS = [
    {
        "name": "Capture",
        "activities": [
            activity("Take the order", "Sales"),
            activity("Check stock", "Warehouse"),
        ],
    },
    {"name": "Fulfil", "activities": [activity("Ship it", "Warehouse")]},
]


# --------------------------------------------------------------------- lanes


async def test_a_lane_per_distinct_participant(client, process_map):
    await capture(client, process_map.id, 1, TWO_PARTICIPANTS)

    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    assert [lane["name"] for lane in canvas["swimlanes"]] == ["Sales", "Warehouse"]


async def test_activities_land_in_their_participant_s_lane(client, process_map):
    await capture(client, process_map.id, 1, TWO_PARTICIPANTS)

    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    lanes = {lane["id"]: lane["name"] for lane in canvas["swimlanes"]}
    placed = {
        node["label"]: lanes.get(node["swimlane_id"])
        for node in canvas["nodes"]
        if node["kind"] == "activity"
    }
    assert placed == {
        "Take the order": "Sales",
        "Check stock": "Warehouse",
        "Ship it": "Warehouse",
    }


async def test_an_activity_with_no_participant_gets_the_unassigned_lane(
    client, process_map
):
    """Leaving it off the diagram would hide real work."""
    await capture(
        client,
        process_map.id,
        1,
        [{"name": "Capture", "activities": [activity("Nobody owns this")]}],
    )

    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    assert [lane["name"] for lane in canvas["swimlanes"]] == ["Unassigned"]


async def test_a_blank_participant_counts_as_unassigned(client, process_map):
    await capture(
        client,
        process_map.id,
        1,
        [{"name": "Capture", "activities": [activity("Spaces", "   ")]}],
    )

    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    assert [lane["name"] for lane in canvas["swimlanes"]] == ["Unassigned"]


# ---------------------------------------------------------------------- flow


async def test_exactly_one_start_and_one_end(client, process_map):
    await capture(client, process_map.id, 1, TWO_PARTICIPANTS)

    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    subtypes = [n["subtype"] for n in canvas["nodes"] if n["kind"] == "event"]
    assert sorted(subtypes) == ["end_normal", "start_normal"]


async def test_the_flow_follows_the_order_the_outline_reads_in(client, process_map):
    await capture(client, process_map.id, 1, TWO_PARTICIPANTS)

    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    assert flow_labels(canvas) == [
        "Start",
        "Take the order",
        "Check stock",
        "Ship it",
        "End",
    ]


async def test_a_nested_step_goes_inside_its_parent_rather_than_after_it(
    client, process_map
):
    """Tab-nesting in the outline is subprocess structure, not sequence.

    Roadmap 09 (#29) changed this. A child used to be spliced into the main
    flow, which meant collapsing the subprocess broke the line through the
    diagram: the level above ran into work it was supposed to be summarising.
    """
    await capture(
        client,
        process_map.id,
        1,
        [
            {
                "name": "Capture",
                "activities": [
                    activity("Pack", "Warehouse", [activity("Print label", "Warehouse")]),
                    activity("Ship", "Warehouse"),
                ],
            }
        ],
    )

    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    assert flow_labels(canvas) == ["Start", "Pack", "Ship", "End"]

    pack = next(n for n in canvas["nodes"] if n["label"] == "Pack")
    label = next(n for n in canvas["nodes"] if n["label"] == "Print label")
    assert pack["subtype"] == "subprocess", "work with steps inside it is a subprocess"
    assert label["parent_node_id"] == pack["id"]


async def test_steps_inside_a_subprocess_run_in_their_own_sequence(
    client, process_map
):
    await capture(
        client,
        process_map.id,
        1,
        [
            {
                "name": "Capture",
                "activities": [
                    activity(
                        "Pack",
                        "Warehouse",
                        [
                            activity("Print label", "Warehouse"),
                            activity("Seal the box", "Warehouse"),
                        ],
                    ),
                ],
            }
        ],
    )

    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    labels = {n["id"]: n["label"] for n in canvas["nodes"]}
    pairs = {
        (labels[e["source_node_id"]], labels[e["target_node_id"]])
        for e in canvas["edges"]
    }
    assert ("Print label", "Seal the box") in pairs
    assert ("Pack", "Print label") not in pairs, "the level above runs past it"


async def test_a_deliberate_activity_type_survives_gaining_steps(
    client, process_map
):
    """Someone who said "User task" and then broke it down meant both."""
    await capture(
        client,
        process_map.id,
        1,
        [
            {
                "name": "Capture",
                "activities": [
                    activity("Review", "Legal", [activity("Read it", "Legal")]),
                ],
            }
        ],
    )
    canvas = await canvas_of(client, process_map.id)
    review = next(n for n in canvas["nodes"] if n["label"] == "Review")
    await client.put(
        f"/api/maps/{process_map.id}/nodes/{review['id']}",
        json={"kind": "activity", "subtype": "user"},
    )

    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    assert next(n for n in canvas["nodes"] if n["label"] == "Review")["subtype"] == "user"


async def test_an_empty_outline_still_gives_a_start_and_an_end(client, process_map):
    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    assert len(canvas["nodes"]) == 2
    assert len(canvas["edges"]) == 1, "start connects straight to end"


# ------------------------------------------------------------------- layout


async def test_generation_lays_everything_out(client, process_map):
    await capture(client, process_map.id, 1, TWO_PARTICIPANTS)

    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    positions = [(n["position_x"], n["position_y"]) for n in canvas["nodes"]]
    assert len(set(positions)) == len(positions), "nothing sits on top of anything"


async def test_milestone_columns_are_carried_over(client, process_map):
    await capture(client, process_map.id, 1, TWO_PARTICIPANTS)

    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    assert [m["name"] for m in canvas["milestones"]] == ["Capture", "Fulfil"]
    by_label = {n["label"]: n for n in canvas["nodes"]}
    assert by_label["Ship it"]["position_x"] > by_label["Take the order"]["position_x"]


# --------------------------------------------------------------- regenerating


async def test_regenerating_keeps_activity_ids(client, process_map):
    """Activities carry what the outline captured; rebuilding would lose it."""
    await capture(client, process_map.id, 1, TWO_PARTICIPANTS)
    await generate(client, process_map.id)
    before = {
        n["label"]: n["id"]
        for n in (await canvas_of(client, process_map.id))["nodes"]
        if n["kind"] == "activity"
    }

    await generate(client, process_map.id)

    after = {
        n["label"]: n["id"]
        for n in (await canvas_of(client, process_map.id))["nodes"]
        if n["kind"] == "activity"
    }
    assert after == before


async def test_regenerating_does_not_pile_up_lanes_or_events(client, process_map):
    await capture(client, process_map.id, 1, TWO_PARTICIPANTS)
    await generate(client, process_map.id)

    await generate(client, process_map.id)
    await generate(client, process_map.id)

    canvas = await canvas_of(client, process_map.id)
    assert len(canvas["swimlanes"]) == 2
    assert len([n for n in canvas["nodes"] if n["kind"] == "event"]) == 2


async def test_generation_records_when_it_happened(client, process_map):
    """Null until Create Diagram runs — the Discovery Map view checks it."""
    before = (await client.get(f"/api/maps/{process_map.id}")).json()
    assert before["diagram_generated_at"] is None

    response = await generate(client, process_map.id)

    assert response.status_code == 200
    assert response.json()["diagram_generated_at"] is not None


async def test_generation_bumps_the_version(client, process_map):
    """An open editor must not save over a diagram it has not seen."""
    before = (await client.get(f"/api/maps/{process_map.id}")).json()["version"]

    await generate(client, process_map.id)

    after = (await client.get(f"/api/maps/{process_map.id}")).json()["version"]
    assert after > before


async def test_editing_the_outline_afterwards_leaves_the_diagram_alone(
    client, process_map
):
    """Sync is one-directional: the diagram is yours once it exists."""
    saved = await capture(client, process_map.id, 1, TWO_PARTICIPANTS)
    await generate(client, process_map.id)
    flow_before = flow_labels(await canvas_of(client, process_map.id))

    # The whole outline back, unchanged, plus one new activity. Sending less
    # would delete what was left out, which is the outline's own contract.
    def keep(entry: dict) -> dict:
        return {
            "id": entry["id"],
            "label": entry["label"],
            "participant": entry["participant"],
            "children": [keep(child) for child in entry["children"]],
        }

    version = (await client.get(f"/api/maps/{process_map.id}")).json()["version"]
    milestones = [
        {
            "id": stage["id"],
            "name": stage["name"],
            "activities": [keep(a) for a in stage["activities"]],
        }
        for stage in saved["milestones"]
    ]
    milestones[0]["activities"].append(activity("Added later", "Sales"))

    await capture(client, process_map.id, version, milestones)

    canvas = await canvas_of(client, process_map.id)
    assert flow_labels(canvas) == flow_before, "the flow was not silently rewritten"
    assert "Added later" in [n["label"] for n in canvas["nodes"]], (
        "the activity exists, it is simply not in the flow until regeneration"
    )


async def test_regenerating_is_how_outline_changes_reach_the_diagram(
    client, process_map
):
    """The other half of the stance: pulling changes through is deliberate."""
    saved = await capture(client, process_map.id, 1, TWO_PARTICIPANTS)
    await generate(client, process_map.id)

    def keep(entry: dict) -> dict:
        return {
            "id": entry["id"],
            "label": entry["label"],
            "participant": entry["participant"],
            "children": [keep(child) for child in entry["children"]],
        }

    version = (await client.get(f"/api/maps/{process_map.id}")).json()["version"]
    milestones = [
        {
            "id": stage["id"],
            "name": stage["name"],
            "activities": [keep(a) for a in stage["activities"]],
        }
        for stage in saved["milestones"]
    ]
    milestones[0]["activities"].append(activity("Added later", "Sales"))
    await capture(client, process_map.id, version, milestones)

    await generate(client, process_map.id)

    assert "Added later" in flow_labels(await canvas_of(client, process_map.id))


# ------------------------------------------------------------- reset layout


async def test_reset_layout_puts_things_back(client, process_map, db_session):
    await capture(client, process_map.id, 1, TWO_PARTICIPANTS)
    await generate(client, process_map.id)
    canvas = await canvas_of(client, process_map.id)
    target = next(n for n in canvas["nodes"] if n["label"] == "Ship it")
    original = (target["position_x"], target["position_y"])

    node = await db_session.get(Node, uuid.UUID(target["id"]))
    node.position_x, node.position_y = 4321, 8765
    await db_session.flush()

    response = await client.post(f"/api/maps/{process_map.id}/layout")

    assert response.status_code == 200
    after = next(
        n for n in (await canvas_of(client, process_map.id))["nodes"]
        if n["id"] == target["id"]
    )
    assert (after["position_x"], after["position_y"]) == original


async def test_reset_layout_leaves_pinned_elements_where_they_are(
    client, process_map, db_session
):
    await capture(client, process_map.id, 1, TWO_PARTICIPANTS)
    await generate(client, process_map.id)
    canvas = await canvas_of(client, process_map.id)
    target = next(n for n in canvas["nodes"] if n["label"] == "Ship it")

    node = await db_session.get(Node, uuid.UUID(target["id"]))
    node.position_x, node.position_y = 4321, 8765
    node.pinned = True
    await db_session.flush()

    await client.post(f"/api/maps/{process_map.id}/layout")

    after = next(
        n for n in (await canvas_of(client, process_map.id))["nodes"]
        if n["id"] == target["id"]
    )
    assert (after["position_x"], after["position_y"]) == (4321, 8765)


async def test_a_viewer_cannot_generate_or_reset(anon_client, db_session, process_map):
    from app.models import roles
    from tests.conftest import authenticate, make_user, publish_map

    await publish_map(db_session, process_map)
    viewer = await make_user(
        db_session, email="viewer@example.com", role=roles.VIEWER, is_admin=False
    )
    await authenticate(anon_client, db_session, viewer)

    assert (await anon_client.post(f"/api/maps/{process_map.id}/diagram")).status_code == 403
    assert (await anon_client.post(f"/api/maps/{process_map.id}/layout")).status_code == 403
