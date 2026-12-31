"""An outline edited after its diagram exists, and a diagram shaped by hand.

The faults these pin down: a step added in the outline arrived unconnected and
on top of another, regenerating deleted every line of a decision, and saving a
step's details dropped it onto its neighbour.
"""
import pytest

from app.models import ProcessMap
from tests.conftest import requires_db
from tests.test_generation import (
    TWO_PARTICIPANTS,
    activity,
    canvas_of,
    capture,
    flow_labels,
    generate,
)

pytestmark = requires_db


async def outline_of(client, map_id) -> dict:
    return (await client.get(f"/api/maps/{map_id}/discovery")).json()


async def drawn(client, process_map: ProcessMap, milestones=TWO_PARTICIPANTS) -> dict:
    """A generated diagram, and the outline as a client would now hold it."""
    await capture(client, process_map.id, 1, milestones)
    assert (await generate(client, process_map.id)).status_code == 200
    return await outline_of(client, process_map.id)


async def save(client, process_map: ProcessMap, outline: dict) -> dict:
    return await capture(
        client, process_map.id, outline["version"], outline["milestones"]
    )


def by_label(canvas: dict) -> dict:
    return {n["label"]: n for n in canvas["nodes"]}


def links(canvas: dict) -> set[tuple]:
    labels = {n["id"]: n["label"] for n in canvas["nodes"]}
    return {
        (labels[e["source_node_id"]], e["label"], labels[e["target_node_id"]])
        for e in canvas["edges"]
    }


def lane_name(canvas: dict, label: str) -> str:
    lanes = {lane["id"]: lane["name"] for lane in canvas["swimlanes"]}
    return lanes[by_label(canvas)[label]["swimlane_id"]]


def assert_nothing_overlaps(canvas: dict) -> None:
    steps = [n for n in canvas["nodes"] if n["kind"] == "activity"]
    for index, a in enumerate(steps):
        for b in steps[index + 1 :]:
            apart = (
                abs(a["position_x"] - b["position_x"]) >= 160
                or abs(a["position_y"] - b["position_y"]) >= 60
            )
            assert apart, f"{a['label']} covers {b['label']}"


async def add_decision(client, process_map: ProcessMap) -> None:
    """Check stock -> In stock? -> Yes: Ship it, No: Order more."""
    canvas = await canvas_of(client, process_map.id)
    nodes = by_label(canvas)

    async def post(kind: str, body: dict) -> dict:
        response = await client.post(f"/api/maps/{process_map.id}/{kind}", json=body)
        assert response.status_code == 201, response.text
        return response.json()

    gateway = await post(
        "nodes",
        {"kind": "gateway", "subtype": "exclusive", "label": "In stock?",
         "position_x": 500, "position_y": 420},
    )
    order = await post(
        "nodes",
        {"kind": "activity", "subtype": "normal", "label": "Order more",
         "position_x": 830, "position_y": 420},
    )
    old = next(
        e for e in canvas["edges"] if e["source_node_id"] == nodes["Check stock"]["id"]
    )
    response = await client.delete(f"/api/maps/{process_map.id}/edges/{old['id']}")
    assert response.status_code == 204, response.text
    for source, label, target in (
        (nodes["Check stock"], None, gateway),
        (gateway, "Yes", nodes["Ship it"]),
        (gateway, "No", order),
    ):
        await post(
            "edges",
            {"source_node_id": source["id"], "target_node_id": target["id"], "label": label},
        )


# ------------------------------------------------------------- adding steps


async def test_a_step_added_in_the_middle_joins_the_flow_there(client, process_map):
    outline = await drawn(client, process_map)
    outline["milestones"][0]["activities"].insert(1, activity("Added", "Sales"))
    await save(client, process_map, outline)

    canvas = await canvas_of(client, process_map.id)
    assert flow_labels(canvas) == [
        "Start", "Take the order", "Added", "Check stock", "Ship it", "End",
    ]
    assert lane_name(canvas, "Added") == "Sales"
    assert_nothing_overlaps(canvas)


@pytest.mark.parametrize(
    ("stage", "index", "expected"),
    [
        (0, 0, ["Start", "Added", "Take the order", "Check stock", "Ship it", "End"]),
        (1, 1, ["Start", "Take the order", "Check stock", "Ship it", "Added", "End"]),
    ],
)
async def test_a_step_added_at_either_end_joins_there(
    client, process_map, stage, index, expected
):
    outline = await drawn(client, process_map)
    outline["milestones"][stage]["activities"].insert(index, activity("Added", "Sales"))
    await save(client, process_map, outline)

    assert flow_labels(await canvas_of(client, process_map.id)) == expected


async def test_several_new_steps_keep_the_order_they_were_written_in(client, process_map):
    outline = await drawn(client, process_map)
    outline["milestones"][1]["activities"] += [
        activity(name, "Warehouse") for name in ("One", "Two", "Three")
    ]
    await save(client, process_map, outline)

    canvas = await canvas_of(client, process_map.id)
    assert flow_labels(canvas)[-5:] == ["Ship it", "One", "Two", "Three", "End"]
    assert_nothing_overlaps(canvas)
    assert canvas["grid"]["lane_height"] > 180, "four stacked steps need a taller band"
    ship = by_label(canvas)["Take the order"]
    assert ship["position_y"] == 60, "the top lane does not move"


async def test_a_band_that_grows_carries_the_lanes_below_with_it(client, process_map):
    outline = await drawn(client, process_map)
    outline["milestones"][0]["activities"] += [
        activity(name, "Sales") for name in ("One", "Two", "Three")
    ]
    await save(client, process_map, outline)

    canvas = await canvas_of(client, process_map.id)
    stock = by_label(canvas)["Check stock"]
    assert int(stock["position_y"] // canvas["grid"]["lane_height"]) == 1
    assert_nothing_overlaps(canvas)


async def test_a_role_given_later_moves_the_step_to_its_lane(client, process_map):
    """The save fires between typing the step and typing who does it."""
    outline = await drawn(client, process_map)
    outline["milestones"][1]["activities"].append(activity("Chase payment"))
    await save(client, process_map, outline)
    assert lane_name(await canvas_of(client, process_map.id), "Chase payment") == "Unassigned"

    outline = await outline_of(client, process_map.id)
    outline["milestones"][1]["activities"][1]["participant"] = "Finance"
    await save(client, process_map, outline)

    canvas = await canvas_of(client, process_map.id)
    assert lane_name(canvas, "Chase payment") == "Finance"
    assert_nothing_overlaps(canvas)


async def test_an_untouched_step_stays_where_it_was_put(client, process_map):
    outline = await drawn(client, process_map)
    before = by_label(await canvas_of(client, process_map.id))["Ship it"]
    outline["milestones"][0]["activities"].append(activity("Added", "Finance"))
    await save(client, process_map, outline)

    after = by_label(await canvas_of(client, process_map.id))["Ship it"]
    assert (after["position_x"], after["position_y"]) == (
        before["position_x"], before["position_y"],
    )


async def test_before_there_is_a_diagram_nothing_is_connected(client, process_map):
    await capture(client, process_map.id, 1, TWO_PARTICIPANTS)
    canvas = await canvas_of(client, process_map.id)
    assert canvas["edges"] == []
    assert canvas["swimlanes"] == []


# --------------------------------------------------- removing and re-levelling


async def test_removing_a_step_closes_the_gap(client, process_map):
    outline = await drawn(client, process_map)
    del outline["milestones"][0]["activities"][1]
    await save(client, process_map, outline)

    assert flow_labels(await canvas_of(client, process_map.id)) == [
        "Start", "Take the order", "Ship it", "End",
    ]


async def test_removing_neighbouring_steps_closes_the_whole_gap(client, process_map):
    outline = await drawn(client, process_map)
    outline["milestones"][0]["activities"] = []
    await save(client, process_map, outline)

    assert flow_labels(await canvas_of(client, process_map.id)) == [
        "Start", "Ship it", "End",
    ]


async def test_removing_from_a_full_lane_leaves_the_rest_inside_it(client, process_map):
    stage = [{"name": "S", "activities": [activity(n, "Sales") for n in "ABC"]},
             {"name": "T", "activities": [activity("D", "Finance")]}]
    outline = await drawn(client, process_map, stage)
    del outline["milestones"][0]["activities"][0]
    await save(client, process_map, outline)

    canvas = await canvas_of(client, process_map.id)
    rows = {k: int(n["position_y"] // canvas["grid"]["lane_height"]) for k, n in by_label(canvas).items()}
    assert (rows["B"], rows["C"], rows["D"]) == (0, 0, 1)
    assert_nothing_overlaps(canvas)


async def test_a_step_moved_inside_another_leaves_the_main_flow(client, process_map):
    outline = await drawn(client, process_map)
    activities = outline["milestones"][0]["activities"]
    activities[0]["children"] = [activities.pop(1)]
    await save(client, process_map, outline)

    canvas = await canvas_of(client, process_map.id)
    assert flow_labels(canvas) == ["Start", "Take the order", "Ship it", "End"]
    assert by_label(canvas)["Take the order"]["subtype"] == "subprocess"


# --------------------------------------------------------- shaped by hand


DECISION = {
    ("Check stock", None, "In stock?"),
    ("In stock?", "Yes", "Ship it"),
    ("In stock?", "No", "Order more"),
}


async def test_regenerating_keeps_a_decision_and_its_lines(client, process_map):
    await drawn(client, process_map)
    await add_decision(client, process_map)
    before = links(await canvas_of(client, process_map.id))

    await generate(client, process_map.id)

    after = links(await canvas_of(client, process_map.id))
    assert DECISION <= after
    assert after == before


async def test_a_step_added_before_a_decision_leads_into_it(client, process_map):
    await drawn(client, process_map)
    await add_decision(client, process_map)
    outline = await outline_of(client, process_map.id)
    outline["milestones"][0]["activities"].append(activity("Count it", "Warehouse"))
    # The step drawn on the diagram reads back as unassigned, and is kept.
    response = await client.put(
        f"/api/maps/{process_map.id}/discovery",
        json={k: outline[k] for k in ("version", "milestones", "unassigned")},
    )
    assert response.status_code == 200, response.text

    after = links(await canvas_of(client, process_map.id))
    assert ("Check stock", None, "Count it") in after
    assert ("Count it", None, "In stock?") in after
    assert ("In stock?", "Yes", "Ship it") in after


async def test_regenerating_an_untouched_flow_still_follows_a_new_order(client, process_map):
    outline = await drawn(client, process_map)
    outline["milestones"][0]["activities"].reverse()
    await save(client, process_map, outline)
    await generate(client, process_map.id)

    assert flow_labels(await canvas_of(client, process_map.id)) == [
        "Start", "Check stock", "Take the order", "Ship it", "End",
    ]


# ------------------------------------------------------------ the details tab


STACKED = [
    {"name": "Forecast", "activities": [
        activity("Run forecast", "Planner"), activity("Adjust", "Planner")]},
    {"name": "Agree", "activities": [activity("Review", "Sales")]},
]


async def save_details(client, process_map, label: str, properties: dict) -> None:
    node = by_label(await canvas_of(client, process_map.id))[label]
    response = await client.put(
        f"/api/maps/{process_map.id}/details/node/{node['id']}",
        json={"properties": properties, "documentation": None},
    )
    assert response.status_code == 200, response.text


async def test_saving_a_system_does_not_move_the_step(client, process_map):
    await drawn(client, process_map, STACKED)
    before = by_label(await canvas_of(client, process_map.id))["Adjust"]

    await save_details(
        client, process_map, "Adjust", {"participants": ["Planner"], "systems": ["Excel"]}
    )

    canvas = await canvas_of(client, process_map.id)
    after = by_label(canvas)["Adjust"]
    assert after["position_y"] == before["position_y"]
    assert_nothing_overlaps(canvas)


async def test_changing_who_does_it_finds_a_free_row(client, process_map):
    stage = [{"name": "S", "activities": [activity("A", "Sales"), activity("B", "Planner")]}]
    await drawn(client, process_map, stage)

    await save_details(client, process_map, "B", {"participants": ["Sales"]})

    canvas = await canvas_of(client, process_map.id)
    assert lane_name(canvas, "B") == "Sales"
    assert_nothing_overlaps(canvas)


async def test_saving_a_step_with_no_role_leaves_it_in_its_lane(client, process_map):
    await drawn(client, process_map, [{"name": "S", "activities": [activity("A")]}])
    await save_details(client, process_map, "A", {"systems": ["Excel"]})
    assert lane_name(await canvas_of(client, process_map.id), "A") == "Unassigned"
