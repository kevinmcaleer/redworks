"""The rules that go with the vocabulary.

Blueworks' element set is curated, and so are the rules about how the elements
may be combined. Three of them are worth enforcing rather than merely
documenting, because each describes a diagram that would be *wrong* rather than
merely untidy:

* **One normal start per process.** Two unconditional starts means nobody can
  say where the process begins. Message and timer starts are different: a
  process genuinely can begin because a message arrived *or* because a date
  passed, so those may repeat.
* **At most three boundary events per activity.** A limit rather than a truth,
  but an activity ringed with exceptions has stopped communicating, which is
  the whole point of the map.
* **Error boundary events always interrupt.** An error is the work having
  failed; there is no version of it where the activity carries on regardless.
  The toggle is not a preference, it is a contradiction.

And one that is structural: a boundary event may only be attached to an
activity, because "while this is happening" only means something for work.

Checked in one place so the rules hold whichever way an element arrives —
through the bulk canvas save or through the per-element endpoints.
"""
import uuid
from dataclasses import dataclass

from app.models import node_kinds


@dataclass(frozen=True)
class Element:
    """The parts of a node these rules care about.

    A plain shape rather than the ORM model, so the same check runs over a save
    payload — where nothing has been written yet — and over stored rows.
    """

    key: object
    kind: str
    subtype: str
    attached_to: object | None = None
    interrupting: bool = True


class VocabularyError(ValueError):
    """A combination of elements the vocabulary does not allow."""


def check(elements: list[Element]) -> None:
    """Raise on the first rule a set of elements breaks.

    Takes the whole set rather than one element because two of the three rules
    are about *how many* — they cannot be answered by looking at an element on
    its own.
    """
    by_key = {element.key: element for element in elements}

    normal_starts = [e for e in elements if e.subtype == node_kinds.START_NORMAL]
    if len(normal_starts) > 1:
        raise VocabularyError(
            f"A process has one normal start event; this has {len(normal_starts)}. "
            "Use a message or timer start if it can begin more than one way."
        )

    # Two things may be attached to an activity, and they mean different
    # things. A boundary event is something that can happen *while the work is
    # going on*; an annotation is a note *about* the work. Only the first is
    # limited, because a note does not compete for the element's edge.
    boundaries: dict[object, int] = {}
    for element in elements:
        is_boundary = node_kinds.is_boundary(element.kind, element.subtype)
        is_annotation = node_kinds.is_annotation(element.kind)

        if not (is_boundary or is_annotation):
            if element.attached_to is not None:
                raise VocabularyError(
                    "Only a boundary event or an annotation can be attached to "
                    "an activity."
                )
            continue

        if element.attached_to is None:
            if is_annotation:
                # A note is allowed to float free — plenty of them are about
                # the process rather than about one step of it.
                continue
            raise VocabularyError(
                "A boundary event has to be attached to the activity it can "
                "interrupt."
            )

        host = by_key.get(element.attached_to)
        if host is None:
            raise VocabularyError(
                "An element is attached to something that is not on this map."
            )
        if not node_kinds.is_activity(host.kind):
            raise VocabularyError(
                "A boundary event can only be attached to an activity — "
                '"while this is happening" only means something for work.'
                if is_boundary
                else "An annotation can only be attached to an activity."
            )

        if is_annotation:
            continue

        if node_kinds.always_interrupting(element.subtype) and not element.interrupting:
            raise VocabularyError(
                "An error boundary event always interrupts: an error is the work "
                "having failed, so there is no version where it carries on."
            )

        boundaries[element.attached_to] = boundaries.get(element.attached_to, 0) + 1
        if boundaries[element.attached_to] > node_kinds.MAX_BOUNDARY_EVENTS:
            raise VocabularyError(
                f"An activity carries at most {node_kinds.MAX_BOUNDARY_EVENTS} "
                "boundary events; beyond that the diagram has stopped "
                "communicating."
            )


def element_of(node, key=None) -> Element:
    """Read the rule-relevant parts off a stored node."""
    data = node.data or {}
    return Element(
        key=key if key is not None else node.id,
        kind=node.kind,
        subtype=node.subtype,
        attached_to=node.attached_to_node_id,
        interrupting=data.get(node_kinds.INTERRUPTING, True) is not False,
    )


def loop_marker(data: dict | None) -> str | None:
    """The loop marker on an activity, if it carries one."""
    marker = (data or {}).get(node_kinds.LOOP_MARKER)
    return marker if marker in node_kinds.LOOP_MARKERS else None


def external_participant(data: dict | None) -> str | None:
    """Who a message event exchanges with, outside the process."""
    name = (data or {}).get(node_kinds.EXTERNAL_PARTICIPANT)
    return name.strip() if isinstance(name, str) and name.strip() else None


def normalise(kind: str, subtype: str, data: dict | None) -> dict:
    """Clean up the data blob for an element of this type.

    Drops keys that mean nothing for the element they are on — a loop marker on
    a gateway, an External Participant on a timer — because a value nobody will
    ever read is a value that will eventually be believed. Also forces the one
    flag that is not a choice.
    """
    cleaned = dict(data or {})

    if not (kind == node_kinds.ACTIVITY and loop_marker(cleaned)):
        cleaned.pop(node_kinds.LOOP_MARKER, None)
    if not node_kinds.carries_message(kind, subtype):
        cleaned.pop(node_kinds.EXTERNAL_PARTICIPANT, None)
    if not node_kinds.is_boundary(kind, subtype):
        cleaned.pop(node_kinds.INTERRUPTING, None)
    elif node_kinds.always_interrupting(subtype):
        cleaned[node_kinds.INTERRUPTING] = True

    # Only work can be drawn shut or stand for another process: there is
    # nothing inside a gateway to hide, and an event is a moment.
    if kind != node_kinds.ACTIVITY:
        cleaned.pop(node_kinds.COLLAPSED, None)
        cleaned.pop(node_kinds.LINK_LOST, None)

    return cleaned


def uuid_or_none(value) -> uuid.UUID | None:
    return value if isinstance(value, uuid.UUID) else None
