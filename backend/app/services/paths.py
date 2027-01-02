"""Which way a process can go besides straight on: every "no", every exception.

The main flow runs through the steps in reading order, passing over those marked
as exceptions. Exception steps listed together are one path: it leaves from the
happy step above it and comes back at the happy step below, unless it says where
else to go. Saying so also ends the path, so the next exception step starts
another from the same place.

Steps said to happen together are one stretch of the main flow: an exception to
any of them comes back after all of them. A path whose step carries on
regardless comes back nowhere, because the main flow never stopped.

``frontend/src/utils/flowPaths.ts`` is the same rule for the process map.
"""
import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field

from app.models import Node, node_kinds


@dataclass(frozen=True)
class Branch:
    source: uuid.UUID
    target: uuid.UUID
    label: str | None = None


@dataclass
class ExceptionPath:
    #: The happy step it leaves from, or the start event.
    host: Node | None
    steps: list[Node] = field(default_factory=list)
    #: Where it goes when it has not said: the next happy step, or the end.
    rejoins: Node | None = None

    @property
    def carries_on(self) -> bool:
        """Whether the step it leaves never stopped. A failed one always has."""
        data = self.steps[0].data or {}
        return (
            self.host is not None
            and self.host.kind == node_kinds.ACTIVITY
            and not _asks(self.host)
            and data.get(node_kinds.CARRIES_ON) is True
            and data.get(node_kinds.TRIGGER) in (node_kinds.LATE, node_kinds.TOLD)
        )

    def says_where_next(self, by_id: dict) -> bool:
        target = (self.steps[-1].data or {}).get(node_kinds.THEN_TO)
        return target == node_kinds.THE_END or target in by_id


def is_exception(node: Node) -> bool:
    """Whether a step is off the main flow.

    Steps inside another are its detail and run in their own sequence, so only
    the top level has paths.
    """
    return node.parent_node_id is None and (
        (node.data or {}).get(node_kinds.EXCEPTION) is True
    )


def main_flow(steps: Iterable[Node]) -> list[Node]:
    """The top-level steps on the happy path."""
    return [s for s in steps if s.parent_node_id is None and not is_exception(s)]


def side_by_side(steps: Iterable[Node]) -> list[list[Node]]:
    """Every run of main-flow steps that happen at the same time.

    A decision has nothing to run beside: what comes after it depends on it.
    """
    runs: list[list[Node]] = [[]]
    for step in main_flow(steps):
        joins = (step.data or {}).get(node_kinds.WITH_PREVIOUS) is True
        if joins and runs[-1] and not _asks(step) and not _asks(runs[-1][-1]):
            runs[-1].append(step)
        else:
            runs.append([step])
    return [run for run in runs if len(run) > 1]


def _asks(node: Node | None) -> bool:
    return node is not None and node_kinds.is_decision(node.subtype, node.label)


def exception_paths(
    ordered: Iterable[Node], start: Node | None, end: Node | None
) -> list[ExceptionPath]:
    steps = list(ordered)
    by_id = {str(step.id): step for step in steps}
    top_level = [step for step in steps if step.parent_node_id is None]
    alongside = {step.id for run in side_by_side(steps) for step in run[1:]}
    paths: list[ExceptionPath] = []
    waiting: list[ExceptionPath] = []
    host, current = start, None
    for step in top_level:
        if not is_exception(step):
            host, current = step, None
            if step.id not in alongside:
                for path in waiting:
                    path.rejoins = step
                waiting = []
            continue
        if current is None:
            current = ExceptionPath(host, rejoins=end)
            paths.append(current)
            waiting.append(current)
        current.steps.append(step)
        if current.says_where_next(by_id):
            current = None
    return paths


def _next_on_main_flow(steps: list[Node]) -> dict[uuid.UUID, uuid.UUID]:
    happy = main_flow(steps)
    return {step.id: following.id for step, following in zip(happy, happy[1:])}


def branches(
    ordered: Iterable[Node], start: Node | None, end: Node | None
) -> list[Branch]:
    """Every line beside the main flow. ``ordered`` is the steps as they read."""
    steps = list(ordered)
    by_id = {str(step.id): step for step in steps}
    paths = exception_paths(steps, start, end)
    onward = _next_on_main_flow(steps)
    hosts = {path.host.id for path in paths if path.host}

    found: list[Branch] = []
    spoken: set[uuid.UUID] = set()
    good_noes: set[uuid.UUID] = set()
    #: Reached by a "no" already. One from further down an exception path is a
    #: way back to it, not the way in.
    entered: set[uuid.UUID] = set()
    place = {step.id: at for at, step in enumerate(steps)}
    for step in steps:
        target = by_id.get((step.data or {}).get(node_kinds.NO_TO))
        if target is None or not _asks(step):
            continue
        spoken.add(step.id)
        # "Any problems?" is good news when the answer is no: the main flow is
        # the "no" already, and the exception is the "yes".
        if step.id in hosts and onward.get(step.id) == target.id:
            good_noes.add(step.id)
            continue
        found.append(Branch(step.id, target.id, "No"))
        if not is_exception(step) or place[step.id] < place[target.id]:
            entered.add(target.id)

    for path in paths:
        first = path.steps[0]
        if path.host and first.id not in entered:
            label = None
            if path.host.id in good_noes:
                good_noes.remove(path.host.id)
                label = "Yes"
            elif _asks(path.host) and path.host.id not in spoken:
                spoken.add(path.host.id)
                label = "No"
            found.append(Branch(path.host.id, first.id, label))

        last = path.steps[-1]
        said = last.data.get(node_kinds.THEN_TO)
        leaves_for = (
            end if said == node_kinds.THE_END else by_id.get(said, path.rejoins)
        )
        if path.carries_on:
            leaves_for = None
        for source, target in zip(path.steps, [*path.steps[1:], leaves_for]):
            if target is not None:
                label = "Yes" if _asks(source) else None
                found.append(Branch(source.id, target.id, label))
    return found
