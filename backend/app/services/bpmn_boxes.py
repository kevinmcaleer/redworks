"""How big each thing is in BPMN, and what it is called in the file."""
import uuid
from dataclasses import dataclass

from app.models import Node, node_kinds
from app.services import paths
from app.services.layout import NODE_HEIGHT, NODE_WIDTH

GATEWAY_SIZE = 36
EVENT_SIZE = 36
#: Between a shape added here and the step it belongs to.
CLEAR = 8
#: The room one diamond takes beside a step.
SLOT = GATEWAY_SIZE + CLEAR

def element_id(raw: uuid.UUID | str) -> str:
    return f"id_{str(raw).replace('-', '')}"


@dataclass
class Box:
    x: float
    y: float
    width: float
    height: float

    @property
    def right(self) -> float:
        return self.x + self.width

    @property
    def bottom(self) -> float:
        return self.y + self.height

    @property
    def middle(self) -> tuple[float, float]:
        return self.x + self.width / 2, self.y + self.height / 2


def box_of(node: Node) -> Box:
    """Where a stored shape is drawn. Circles and diamonds sit in its middle."""
    width, height = node.width or NODE_WIDTH, node.height or NODE_HEIGHT
    box = Box(node.position_x, node.position_y, width, height)
    small = size_in_bpmn(node)
    if small is None:
        return box
    x, y = box.middle
    return Box(x - small / 2, y - small / 2, small, small)


def size_in_bpmn(node: Node) -> int | None:
    """The size of a step BPMN does not draw as a box."""
    if node.kind != node_kinds.ACTIVITY or node.linked_map_id:
        return None
    if node.subtype == node_kinds.WAIT:
        return EVENT_SIZE
    return 50 if asks(node) else None


def asks(node: Node) -> bool:
    return (
        node.kind == node_kinds.ACTIVITY
        and node.subtype != node_kinds.SUBPROCESS
        and node_kinds.is_decision(node.subtype, node.label)
    )


def is_optional(node: Node) -> bool:
    """Only for the main flow: an exception is already something that may not be."""
    return (
        (node.data or {}).get(node_kinds.OPTIONAL) is True
        and node.parent_node_id is None
        and not paths.is_exception(node)
        and not asks(node)
    )
