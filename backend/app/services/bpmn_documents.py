"""Documents in an exported BPMN file: a page above each step that touches one.

BPMN calls a document a data object, and lets the same one be drawn as often
as it is needed, each time in the state it is in. A dotted arrow goes into a
step from what it reads, and out of it to what it makes or changes, as on the
process map.
"""
import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from app.models import Node, document as vocabulary
from app.schemas.document import StepDocument
from app.services.bpmn_boxes import CLEAR, Box, size_in_bpmn
from app.services.layout import NODE_WIDTH

PAGE_WIDTH = 28
PAGE_HEIGHT = 36
#: From one page to the next, with room for a name under each in tools that
#: put it there whatever the file says.
PITCH = 52
NAME_WIDTH = 90
#: How far each thing is from the left of its step.
OUT_LINE, IN_LINE, PAGE = 8, 18, 34

READS = frozenset({vocabulary.USE, vocabulary.REVIEW})

#: What a document is once a step has done this, unless the step says.
STATES = {
    vocabulary.CREATE: "Created",
    vocabulary.UPDATE: "Updated",
    vocabulary.REVIEW: "In review",
    vocabulary.APPROVE: "Approved",
    vocabulary.ARCHIVE: "Archived",
    vocabulary.DESTROY: "Destroyed",
}


@dataclass(frozen=True)
class DocumentPage:
    """One document as one step finds it, or leaves it."""

    id: str
    said: StepDocument
    box: Box
    name_box: Box
    route: list[tuple[float, float]]

    @property
    def is_read(self) -> bool:
        return self.said.action in READS

    @property
    def state(self) -> str | None:
        return self.said.status or STATES.get(self.said.action)

    @property
    def line_id(self) -> str:
        return f"{self.id}_line"


def room_for(documents: Sequence[StepDocument]) -> float:
    """The height a step's documents take above it."""
    return len(documents) * PITCH


def object_id(said: StepDocument) -> str:
    """The document itself, wherever in the process it is drawn."""
    return f"document_{uuid.uuid5(uuid.NAMESPACE_OID, said.name.strip().lower()).hex}"


def above(
    node: Node, box: Box, documents: Sequence[StepDocument]
) -> list[DocumentPage]:
    """A page for each, those that are read nearest so that no lines cross."""
    left = box.middle[0] - max(box.width, NODE_WIDTH) / 2
    top = box.y - CLEAR - room_for(documents)
    pages = []
    ordered = sorted(documents, key=lambda said: said.action in READS)
    for at, said in enumerate(ordered):
        page = Box(left + PAGE, top + at * PITCH, PAGE_WIDTH, PAGE_HEIGHT)
        pages.append(
            DocumentPage(
                id=f"page_{node.id.hex}_{at}",
                said=said,
                box=page,
                name_box=Box(page.right + 4, page.y, NAME_WIDTH, PAGE_HEIGHT),
                route=_route(node, box, page, left, said.action in READS),
            )
        )
    return pages


def around(pages: Sequence[DocumentPage]) -> Box:
    """What a step's pages and their names take up, for lines to keep clear of."""
    left = min(page.box.x for page in pages) - PAGE
    right = max(page.name_box.right for page in pages)
    top = min(page.box.y for page in pages)
    bottom = max(page.box.bottom for page in pages)
    return Box(left, top, right - left, bottom - top)


def _route(
    node: Node, box: Box, page: Box, left: float, is_read: bool
) -> list[tuple[float, float]]:
    x = left + (IN_LINE if is_read else OUT_LINE)
    points = [(page.x, page.middle[1]), (x, page.middle[1])]
    if size_in_bpmn(node) is None:
        points.append((x, box.y))
    else:
        # The upper left side of a diamond or a circle, one above the other.
        up = box.height * (0.3 if is_read else 0.16)
        y = box.middle[1] - up
        points += [(x, y), (box.x + up, y)]
    return points if is_read else points[::-1]
