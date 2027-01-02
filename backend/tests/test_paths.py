"""Exception paths: the lines beside the main flow, and keeping them on a save."""
import uuid

import pytest

from app.models import Node, node_kinds
from app.services import paths
from tests.conftest import requires_db
from tests.test_generation import activity
from tests.test_outline_sync import canvas_of, drawn, links, save


def _step(name: str, parent: Node | None = None, **data) -> Node:
    return Node(
        id=uuid.uuid5(uuid.NAMESPACE_OID, name),
        kind=node_kinds.ACTIVITY,
        subtype=node_kinds.NORMAL,
        label=name,
        parent_node_id=parent.id if parent else None,
        data=data,
    )


def _off(name: str, **data) -> Node:
    return _step(name, exception=True, **data)


def _id(name: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_OID, name))


def _branches(*steps: Node) -> list[str]:
    start, end = _step("start"), _step("end")
    names = {step.id: step.label for step in (start, *steps, end)}
    return [
        f"{names[b.source]}>{names[b.target]}" + (f" {b.label}" if b.label else "")
        for b in paths.branches(steps, start, end)
    ]


@pytest.mark.parametrize(
    ("steps", "expected"),
    [
        ([_step("a"), _step("b")], []),
        ([_step("a"), _off("x"), _off("y"), _step("b")], ["a>x", "x>y", "y>b"]),
        ([_step("a"), _off("x")], ["a>x", "x>end"]),
        ([_off("x"), _step("a")], ["start>x", "x>a"]),
        (
            [_step("a"), _off("x", then_to=_id("a")), _off("y", then_to="end"), _step("b")],
            ["a>x", "x>a", "a>y", "y>end"],
        ),
        ([_step("a"), _off("x", then_to="gone"), _step("b")], ["a>x", "x>b"]),
        ([_step("ok?"), _off("x"), _step("b")], ["ok?>x No", "x>b"]),
        ([_step("bad?", no_to=_id("b")), _off("x"), _step("b")], ["bad?>x Yes", "x>b"]),
        ([_step("ok?", no_to=_id("x")), _step("b"), _off("x")], ["ok?>x No", "x>end"]),
        (
            [_step("a"), _off("x"), _off("fixed?", no_to=_id("x")), _step("b")],
            ["fixed?>x No", "a>x", "x>fixed?", "fixed?>b Yes"],
        ),
        (
            [_step("a"), _off("f?", then_to="end", no_to=_id("x")), _off("x")],
            ["f?>x No", "a>f?", "f?>end Yes", "x>end"],
        ),
        # A "no" left behind by a step that no longer asks anything.
        ([_step("a", no_to=_id("b")), _step("c"), _step("b")], []),
    ],
)
def test_the_lines_beside_the_main_flow(steps, expected):
    assert _branches(*steps) == expected


def test_a_step_inside_another_is_never_off_the_main_flow():
    parent = _step("a")
    inside = _step("i", parent, exception=True)

    assert paths.main_flow([parent, inside, _off("x")]) == [parent]
    assert not paths.is_exception(inside)


@pytest.mark.parametrize(
    ("subtype", "label", "expected"),
    [
        ("normal", "Ready? ", True),
        ("normal", "Ready", False),
        ("normal", None, False),
        ("decision", "Ready", True),
        ("wait", "Ready?", False),
    ],
)
def test_what_counts_as_a_decision(subtype, label, expected):
    assert node_kinds.is_decision(subtype, label) is expected


# ------------------------------------------------------------- on the diagram

ALONG = [("Start", None, "Match"), ("Match", None, "Pay"), ("Pay", None, "End")]
ASIDE = [("Match", None, "Fix"), ("Fix", None, "Pay")]


def _match_fix_pay(**fix) -> list[dict]:
    steps = [activity("Match"), {**activity("Fix"), **fix}, activity("Pay")]
    return [{"name": "Validate", "activities": steps}]


@requires_db
async def test_a_new_diagram_runs_past_the_exception(client, process_map):
    await drawn(client, process_map, _match_fix_pay(data={"exception": True}))

    assert links(await canvas_of(client, process_map.id)) == {*ALONG, *ASIDE}


@requires_db
async def test_a_drawn_diagram_follows_a_step_off_the_main_flow_and_back(
    client, process_map
):
    outline = await drawn(client, process_map, _match_fix_pay())
    fix = outline["milestones"][0]["activities"][1]

    fix["data"] = {"exception": True}
    outline["version"] = (await save(client, process_map, outline))["version"]
    assert links(await canvas_of(client, process_map.id)) == {*ALONG, *ASIDE}

    fix["data"] = {}
    await save(client, process_map, outline)
    assert links(await canvas_of(client, process_map.id)) == {ALONG[0], ALONG[2], *ASIDE}


def _run_names(*steps: Node) -> list[list[str]]:
    return [[step.label for step in run] for run in paths.side_by_side(steps)]


def test_steps_at_the_same_time_are_one_run():
    steps = [
        _step("a"),
        _step("b", with_previous=True),
        _off("late"),
        _step("c", with_previous=True),
        _step("d"),
    ]
    assert _run_names(*steps) == [["a", "b", "c"]]


def test_nothing_runs_beside_a_decision():
    assert _run_names(_step("Ready?"), _step("b", with_previous=True)) == []


def test_a_path_whose_step_carries_on_comes_back_nowhere():
    late = _off("late", trigger="late", carries_on=True)
    assert _branches(_step("a"), late, _step("b")) == ["a>late"]


def test_a_step_that_failed_cannot_carry_on():
    failed = _off("failed", carries_on=True)
    assert _branches(_step("a"), failed, _step("b")) == ["a>failed", "failed>b"]
