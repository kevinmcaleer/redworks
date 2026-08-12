"""Documented properties: typed answers, and the one that drives the lanes.

The properties service is where "what does this element say about itself" is
answered for activities, milestones and processes alike, so most of these
assert the same behaviour against more than one kind of target on purpose.
"""
import uuid

import pytest

from app.models import Milestone, Node, Swimlane, node_kinds, properties
from app.services import layout
from app.services import properties as service
from tests.conftest import SYSTEM_ORG_ID, requires_db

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


async def _milestone(db_session, map_id) -> Milestone:
    row = Milestone(id=uuid.uuid4(), map_id=map_id, name="Ordering", order_index=0)
    db_session.add(row)
    await db_session.flush()
    return row


async def _lane(db_session, map_id, name, order_index=0) -> Swimlane:
    row = Swimlane(id=uuid.uuid4(), map_id=map_id, name=name, order_index=order_index)
    db_session.add(row)
    await db_session.flush()
    await db_session.refresh(row)
    return row


# ------------------------------------------------------------- definitions


async def test_the_predefined_set_is_seeded(db_session):
    keys = {definition.key for definition in await service.definitions(db_session, SYSTEM_ORG_ID)}

    assert properties.PARTICIPANTS in keys
    assert properties.WORK_TIME in keys and properties.WAIT_TIME in keys
    assert keys == {definition.key for definition in properties.DEFINITIONS}


async def test_definitions_come_back_in_the_order_the_tab_asks_them(db_session):
    ordered = [definition.key for definition in await service.definitions(db_session, SYSTEM_ORG_ID)]

    assert ordered == [definition.key for definition in properties.DEFINITIONS]


# ------------------------------------------------------------------ typing


async def test_a_number_is_stored_as_one_so_it_can_be_totalled(db_session, process_map):
    node = await _node(db_session, process_map.id)

    await service.write(db_session, properties.NODE, node.id, {properties.COST: "42.5"}, SYSTEM_ORG_ID)

    assert (await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID))[
        properties.COST
    ] == 42.5


async def test_a_date_is_stored_as_one_so_it_can_be_sorted(db_session, process_map):
    node = await _node(db_session, process_map.id)

    await service.write(
        db_session, properties.NODE, node.id, {properties.DUE_DATE: "2026-09-01"}
    , SYSTEM_ORG_ID)

    assert (await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID))[
        properties.DUE_DATE
    ] == "2026-09-01"


async def test_something_unparseable_is_kept_rather_than_dropped(db_session, process_map):
    """What someone typed is evidence, even when it is not a date."""
    node = await _node(db_session, process_map.id)

    await service.write(
        db_session, properties.NODE, node.id, {properties.DUE_DATE: "end of Q3"}
    , SYSTEM_ORG_ID)

    assert (await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID))[
        properties.DUE_DATE
    ] == "end of Q3"


async def test_a_list_property_keeps_every_entry_in_order(db_session, process_map):
    node = await _node(db_session, process_map.id)

    await service.write(
        db_session,
        properties.NODE,
        node.id,
        {properties.SYSTEMS: ["Salesforce", "SAP", "the spreadsheet"]}, SYSTEM_ORG_ID
    )

    assert (await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID))[
        properties.SYSTEMS
    ] == ["Salesforce", "SAP", "the spreadsheet"]


async def test_a_single_value_for_a_list_property_still_reads_as_a_list(
    db_session, process_map
):
    node = await _node(db_session, process_map.id)

    await service.write(
        db_session, properties.NODE, node.id, {properties.EXPERTS: "Priya"}
    , SYSTEM_ORG_ID)

    assert (await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID))[
        properties.EXPERTS
    ] == ["Priya"]


async def test_an_unanswered_question_is_absent_rather_than_blank(
    db_session, process_map
):
    """An unanswered question and an answer of "nothing" are different."""
    node = await _node(db_session, process_map.id)

    assert await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID) == {}


async def test_answering_again_replaces_the_previous_answer(db_session, process_map):
    node = await _node(db_session, process_map.id)
    await service.write(
        db_session, properties.NODE, node.id, {properties.INPUTS: ["A", "B"]}
    , SYSTEM_ORG_ID)

    await service.write(db_session, properties.NODE, node.id, {properties.INPUTS: ["C"]}, SYSTEM_ORG_ID)

    assert (await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID))[
        properties.INPUTS
    ] == ["C"]


async def test_an_answer_can_be_withdrawn(db_session, process_map):
    node = await _node(db_session, process_map.id)
    await service.write(db_session, properties.NODE, node.id, {properties.COST: 10}, SYSTEM_ORG_ID)

    await service.write(db_session, properties.NODE, node.id, {properties.COST: None}, SYSTEM_ORG_ID)

    assert properties.COST not in await service.read_all(
        db_session, properties.NODE, node.id
    , SYSTEM_ORG_ID)


async def test_writing_one_property_leaves_the_others_alone(db_session, process_map):
    """A dialog showing one tab must not wipe what the others recorded."""
    node = await _node(db_session, process_map.id)
    await service.write(
        db_session,
        properties.NODE,
        node.id,
        {properties.COST: 10, properties.RISK: "high"}, SYSTEM_ORG_ID
    )

    await service.write(db_session, properties.NODE, node.id, {properties.COST: 20}, SYSTEM_ORG_ID)

    answers = await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID)
    assert answers[properties.COST] == 20
    assert answers[properties.RISK] == "high"


async def test_a_property_nobody_defined_is_ignored(db_session, process_map):
    node = await _node(db_session, process_map.id)

    await service.write(db_session, properties.NODE, node.id, {"favourite_colour": "red"}, SYSTEM_ORG_ID)

    assert await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID) == {}


# ---------------------------------------------------------------- carriers


async def test_a_milestone_documents_exactly_as_an_activity_does(
    db_session, process_map
):
    milestone = await _milestone(db_session, process_map.id)

    await service.write(
        db_session,
        properties.MILESTONE,
        milestone.id,
        {properties.BUSINESS_OWNERS: ["Sales"], properties.WAIT_TIME: 2880}, SYSTEM_ORG_ID
    )

    answers = await service.read_all(db_session, properties.MILESTONE, milestone.id, SYSTEM_ORG_ID)
    assert answers[properties.BUSINESS_OWNERS] == ["Sales"]
    assert answers[properties.WAIT_TIME] == 2880


async def test_a_process_carries_properties_too(db_session, process_map):
    await service.write(
        db_session, properties.MAP, process_map.id, {properties.CUSTOMERS: ["Retail"]}
    , SYSTEM_ORG_ID)

    assert (await service.read_all(db_session, properties.MAP, process_map.id, SYSTEM_ORG_ID))[
        properties.CUSTOMERS
    ] == ["Retail"]


async def test_two_targets_do_not_see_each_others_answers(db_session, process_map):
    one = await _node(db_session, process_map.id)
    other = await _node(db_session, process_map.id)
    await service.write(db_session, properties.NODE, one.id, {properties.COST: 5}, SYSTEM_ORG_ID)

    assert await service.read_all(db_session, properties.NODE, other.id, SYSTEM_ORG_ID) == {}


# -------------------------------------------------------------- cycle time


@pytest.mark.parametrize(
    "work,wait,expected",
    [
        (10, 2880, 2890),
        (10, None, 10),
        (None, 2880, 2880),
        (None, None, None),
    ],
)
def test_cycle_time_is_work_plus_wait(work, wait, expected):
    """Kept as two questions: the gap between them is the finding."""
    answers = {}
    if work is not None:
        answers[properties.WORK_TIME] = work
    if wait is not None:
        answers[properties.WAIT_TIME] = wait

    assert service.cycle_time(answers) == expected


async def test_cycle_time_totals_from_what_was_stored(db_session, process_map):
    node = await _node(db_session, process_map.id)

    await service.write(
        db_session,
        properties.NODE,
        node.id,
        {properties.WORK_TIME: 15, properties.WAIT_TIME: 1440}, SYSTEM_ORG_ID
    )

    answers = await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID)
    assert service.cycle_time(answers) == 1455


# ------------------------------------------------------------- participant


async def test_participants_reads_from_where_the_lanes_read_it(
    db_session, process_map
):
    node = await _node(db_session, process_map.id, participant="Warehouse")

    assert (await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID))[
        properties.PARTICIPANTS
    ] == ["Warehouse"]


async def test_answering_participants_moves_the_activity_between_lanes(
    db_session, process_map
):
    """One source of truth: the property and the lane cannot disagree."""
    lane = await _lane(db_session, process_map.id, "Warehouse", 0)
    finance = await _lane(db_session, process_map.id, "Finance", 1)
    node = await _node(db_session, process_map.id, participant="Warehouse")
    node.swimlane_id = lane.id

    await service.write(
        db_session, properties.NODE, node.id, {properties.PARTICIPANTS: ["Finance"]}
    , SYSTEM_ORG_ID)

    assert node.participant == "Finance"
    assert node.swimlane_id == finance.id
    # The row moved with the lane; the column — when it happens — did not.
    assert node.position_y == layout.lane_row_y([lane, finance], finance.id, layout.LANE_HEIGHT)
    assert node.position_x == 0
    assert (await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID))[
        properties.PARTICIPANTS
    ] == ["Finance"]


async def test_a_participant_nobody_has_used_grows_a_lane(db_session, process_map):
    """The canvas's rule, honoured here too: a new name creates a lane."""
    await _lane(db_session, process_map.id, "Warehouse", 0)
    node = await _node(db_session, process_map.id, participant="Warehouse")

    await service.write(
        db_session, properties.NODE, node.id, {properties.PARTICIPANTS: ["AP Clerk"]}
    , SYSTEM_ORG_ID)

    lanes = list((await db_session.execute(
        Swimlane.__table__.select().where(Swimlane.map_id == process_map.id)
    )).mappings())
    created = next(l for l in lanes if l["name"] == "AP Clerk")
    # At the bottom, after every lane that already existed.
    assert created["order_index"] == 1
    assert node.swimlane_id == created["id"]


async def test_clearing_participants_leaves_the_activity_unassigned(
    db_session, process_map
):
    lane = await _lane(db_session, process_map.id, "Warehouse", 0)
    node = await _node(db_session, process_map.id, participant="Warehouse")
    node.swimlane_id = lane.id

    await service.write(
        db_session, properties.NODE, node.id, {properties.PARTICIPANTS: []}
    , SYSTEM_ORG_ID)

    assert node.participant is None
    assert node.swimlane_id is None


async def test_a_second_participant_does_not_silently_win(db_session, process_map):
    """A node has one lane; the first entry is the one it goes in."""
    node = await _node(db_session, process_map.id)

    await service.write(
        db_session,
        properties.NODE,
        node.id,
        {properties.PARTICIPANTS: ["Warehouse", "Finance"]}, SYSTEM_ORG_ID
    )

    assert node.participant == "Warehouse"


async def test_participants_on_a_milestone_is_an_ordinary_property(
    db_session, process_map
):
    """Only activities sit in lanes, so only there is the column the store."""
    milestone = await _milestone(db_session, process_map.id)

    await service.write(
        db_session,
        properties.MILESTONE,
        milestone.id,
        {properties.PARTICIPANTS: ["Sales", "Finance"]}, SYSTEM_ORG_ID
    )

    assert (await service.read_all(db_session, properties.MILESTONE, milestone.id, SYSTEM_ORG_ID))[
        properties.PARTICIPANTS
    ] == ["Sales", "Finance"]


async def test_clearing_everything_leaves_nothing_behind(db_session, process_map):
    node = await _node(db_session, process_map.id)
    await service.write(db_session, properties.NODE, node.id, {properties.COST: 1}, SYSTEM_ORG_ID)

    await service.clear(db_session, properties.NODE, node.id)

    assert await service.read_all(db_session, properties.NODE, node.id, SYSTEM_ORG_ID) == {}
