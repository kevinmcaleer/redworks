"""Lines with square corners that go round what is in the way."""
from collections.abc import Iterable, Iterator, Sequence

from app.services.bpmn_boxes import Box

Point = tuple[float, float]
Path = list[Point]

#: How far a line stays from a shape it goes round, and turns before one.
STEP = 12
#: The least space above or below a shape that looks like space.
ROOM = 5


def route(
    source: Box,
    target: Box,
    *,
    around: Sequence[Box] = (),
    leaves_below: bool = False,
    turns_off: bool = False,
) -> Path:
    """From the edge of one shape to the edge of the next, past the others.

    The plainest way that touches nothing else, or the one that touches least.
    ``leaves_below`` is for an event on a step's bottom edge, and ``turns_off``
    for a "no", which leaves a diamond by another corner than the "yes".
    """
    # An event on the edge of a step stands on it, so that one is no obstacle.
    obstacles = [box for box in around if not (leaves_below and _meet(box, source))]
    ways = [*_ahead(source, target)] if not (leaves_below or turns_off) else []
    ways += _down_or_up(source, target, down_only=leaves_below)
    feet = sorted(
        {box.bottom + STEP for box in (*obstacles, source, target)}
        | ({box.y - STEP for box in (*obstacles, source, target)}),
        key=lambda y: abs(y - source.middle[1]),
    )
    ways += _round(source, target, feet, leaves_below=leaves_below)
    if turns_off:
        ways += _ahead(source, target)
    return min(ways, key=lambda way: sum(crosses(way, box, ROOM) for box in obstacles))


def _ahead(source: Box, target: Box) -> Iterator[Path]:
    """Out of the right side and into the left."""
    (_, from_y), (_, to_y) = source.middle, target.middle
    if target.x < source.right:
        return
    if from_y == to_y:
        yield [(source.right, from_y), (target.x, to_y)]
        return
    for bend in (
        max(target.x - STEP, (source.right + target.x) / 2),
        min(source.right + STEP, (source.right + target.x) / 2),
    ):
        yield [(source.right, from_y), (bend, from_y), (bend, to_y), (target.x, to_y)]


def _down_or_up(source: Box, target: Box, *, down_only: bool) -> Iterator[Path]:
    """Out of the top or the bottom, then straight in."""
    from_x, to_y = source.middle[0], target.middle[1]
    below = to_y > source.bottom
    if not below and (down_only or to_y > source.y):
        return
    leaves = source.bottom if below else source.y
    if target.x > from_x:
        yield [(from_x, leaves), (from_x, to_y), (target.x, to_y)]
    elif target.x <= from_x <= target.right:
        yield [(from_x, leaves), (from_x, target.y if below else target.bottom)]


def _round(
    source: Box, target: Box, levels: Iterable[float], *, leaves_below: bool
) -> Iterator[Path]:
    """Along a clear level above or below, and back in from the left."""
    from_x, from_y = source.middle
    before, to_y = target.x - STEP, target.middle[1]
    for level in levels:
        into = [(before, level), (before, to_y), (target.x, to_y)]
        if level > source.bottom:
            yield [(from_x, source.bottom), (from_x, level), *into]
        elif level < source.y and not leaves_below:
            yield [(from_x, source.y), (from_x, level), *into]


def crosses(way: Path, box: Box, room: float = 0) -> int:
    """How many stretches of a line run into a shape, or that near its long edges."""
    return sum(
        min(ax, bx) < box.right
        and max(ax, bx) > box.x
        and min(ay, by) < box.bottom + room
        and max(ay, by) > box.y - room
        for (ax, ay), (bx, by) in zip(way, way[1:])
    )


def _meet(one: Box, other: Box) -> bool:
    return (
        one.x < other.right
        and other.x < one.right
        and one.y < other.bottom
        and other.y < one.bottom
    )
