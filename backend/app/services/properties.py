"""Reading and writing an element's documented properties.

One target kind is not special: an activity, a milestone and a process are all
asked the same questions, and this service is written against
``(target_kind, target_id)`` throughout so that stays true.

Values arrive from the API as JSON — a string, a number, a date string, or a
list of strings for a list property — and are stored in the typed column the
definition calls for. Coercion happens here rather than at the edge because the
definition is what decides the type, and only this module reads definitions.

**Participant is the exception, and deliberately so.** It is a documented
property like the rest, but its store is ``nodes.participant``: the lane
coupling reads it for every node on every render, and putting a join and a
type-dispatch in front of that would buy nothing. So this module reads and
writes the column when asked about Participants on a node, which keeps one
source of truth while the Details tab still lists it with everything else.
See migration 010 for the full reasoning.
"""
import re
import uuid
from datetime import date, datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    ElementPropertyValue,
    HiddenProperty,
    Node,
    PropertyDefinition,
    document,
    properties,
)
from app.services import glossary as glossary_service
from app.services import lanes as lanes_service


class NotInGlossary(Exception):
    """An enumerated property was given a value outside its defined set."""

    def __init__(self, label: str, value: str) -> None:
        super().__init__(
            f"{value!r} is not one of the allowed values for {label}. "
            "An administrator defines the set in the glossary."
        )


class NotEditable(Exception):
    """The predefined set cannot be redefined, only hidden."""


async def ensure_definitions(db: AsyncSession) -> int:
    """Make sure the predefined set exists, adding any that do not.

    Migration 010 seeds these into a database that is being upgraded. This
    covers the other way in — a database created from the models, which is what
    the test suite does — and makes the seed idempotent either way, so the
    definitions are a fact about the code rather than about how a particular
    database happened to be built.

    Returns how many were added, which is zero on every run but the first.
    """
    existing = set(
        await db.scalars(
            select(PropertyDefinition.key).where(
                PropertyDefinition.organization_id.is_(None)
            )
        )
    )

    added = 0
    for index, definition in enumerate(properties.DEFINITIONS):
        if definition.key in existing:
            continue
        db.add(
            PropertyDefinition(
                key=definition.key,
                label=definition.label,
                value_type=definition.value_type,
                group_name=definition.group,
                help_text=definition.help_text or None,
                order_index=index,
            )
        )
        added += 1

    if added:
        await db.flush()
    return added


async def _hidden_ids(db: AsyncSession, organization_id: uuid.UUID) -> set[uuid.UUID]:
    rows = await db.scalars(
        select(HiddenProperty.definition_id).where(
            HiddenProperty.organization_id == organization_id
        )
    )
    return set(rows)


async def definitions(
    db: AsyncSession, organization_id: uuid.UUID
) -> list[PropertyDefinition]:
    """Every question this organisation's Details tab asks, in order.

    The predefined set minus what the organisation has hidden, plus what it has
    defined for itself. Hiding removes the question everywhere at once — that
    is what a per-organisation decision about a shared vocabulary means.
    """
    hidden = await _hidden_ids(db, organization_id)
    rows = await db.scalars(
        select(PropertyDefinition)
        .where(
            (PropertyDefinition.organization_id.is_(None))
            | (PropertyDefinition.organization_id == organization_id)
        )
        .order_by(PropertyDefinition.order_index, PropertyDefinition.key)
    )
    return [definition for definition in rows if definition.id not in hidden]


async def admin_definitions(
    db: AsyncSession, organization_id: uuid.UUID
) -> list[tuple[PropertyDefinition, bool]]:
    """The full set including hidden ones, flagged, for the admin page.

    The admin page is where hiding is undone, so it is the one place that must
    still see what everyone else no longer does.
    """
    hidden = await _hidden_ids(db, organization_id)
    rows = await db.scalars(
        select(PropertyDefinition)
        .where(
            (PropertyDefinition.organization_id.is_(None))
            | (PropertyDefinition.organization_id == organization_id)
        )
        .order_by(PropertyDefinition.order_index, PropertyDefinition.key)
    )
    return [(definition, definition.id in hidden) for definition in rows]


async def _definitions_by_key(
    db: AsyncSession, organization_id: uuid.UUID
) -> dict[str, PropertyDefinition]:
    return {
        definition.key: definition
        for definition in await definitions(db, organization_id)
    }


def _coerce(definition: PropertyDefinition, value) -> dict:
    """Put one value in the column its type calls for.

    An unparseable date or number is kept as text rather than dropped: what
    someone typed is evidence, and silently discarding it would lose the only
    record that they answered at all.
    """
    if definition.value_type == properties.NUMBER or definition.value_type == properties.DURATION:
        try:
            return {"value_number": float(value)}
        except (TypeError, ValueError):
            return {"value_text": str(value)}

    if definition.value_type == properties.DATE:
        if isinstance(value, date):
            return {"value_date": value}
        try:
            return {"value_date": datetime.fromisoformat(str(value)[:10]).date()}
        except (TypeError, ValueError):
            return {"value_text": str(value)}

    return {"value_text": str(value)}


def _read(definition: PropertyDefinition, row: ElementPropertyValue):
    if row.value_number is not None and definition.value_type in (
        properties.NUMBER,
        properties.DURATION,
    ):
        return row.value_number
    if row.value_date is not None:
        return row.value_date.isoformat()
    return row.value_text


async def read_all(
    db: AsyncSession,
    target_kind: str,
    target_id: uuid.UUID,
    organization_id: uuid.UUID,
) -> dict:
    """Every answer this element has given, keyed by property.

    List properties come back as lists even when they hold one entry, and
    missing properties are simply absent — an unanswered question and an answer
    of "nothing" are different, and a blank string would claim the second.

    Answers to hidden properties are absent too: hiding removes the question
    from the organisation, and the stored value waits for an unhide.
    """
    answers = await read_many(db, [(target_kind, target_id)], organization_id)
    return answers.get((target_kind, target_id), {})


async def read_many(
    db: AsyncSession,
    targets: list[tuple[str, uuid.UUID]],
    organization_id: uuid.UUID,
) -> dict[tuple[str, uuid.UUID], dict]:
    """`read_all` for a whole view's worth of elements, in one query.

    The Documentation view asks the same question of every element on a map;
    a query per element would make the page cost a round trip per row.
    """
    if not targets:
        return {}

    by_key = await _definitions_by_key(db, organization_id)
    by_id = {definition.id: definition for definition in by_key.values()}
    wanted = set(targets)

    rows = await db.scalars(
        select(ElementPropertyValue)
        .where(
            ElementPropertyValue.target_id.in_({target_id for _, target_id in wanted})
        )
        .order_by(ElementPropertyValue.position, ElementPropertyValue.id)
    )

    answers: dict[tuple[str, uuid.UUID], dict] = {target: {} for target in wanted}
    for row in rows:
        target = (row.target_kind, row.target_id)
        definition = by_id.get(row.definition_id)
        if definition is None or target not in wanted:
            continue
        value = _read(definition, row)
        if definition.value_type == properties.TEXT_LIST:
            answers[target].setdefault(definition.key, []).append(value)
        else:
            answers[target][definition.key] = value

    node_ids = [
        target_id for kind, target_id in wanted if kind == properties.NODE
    ]
    if node_ids:
        spoken = await db.execute(
            select(Node.id, Node.participant).where(Node.id.in_(node_ids))
        )
        for node_id, participant in spoken:
            target = (properties.NODE, node_id)
            cleaned = (participant or "").strip()
            if cleaned:
                answers[target][properties.PARTICIPANTS] = [cleaned]
            else:
                answers[target].pop(properties.PARTICIPANTS, None)

    return answers


async def write(
    db: AsyncSession,
    target_kind: str,
    target_id: uuid.UUID,
    answers: dict,
    organization_id: uuid.UUID,
) -> None:
    """Record the answers given, replacing what this element said before.

    Only the properties present in ``answers`` are touched. A property whose
    value is ``None`` or an empty list is cleared, which is how an answer is
    withdrawn; one that is simply absent is left alone, so a dialog that shows
    one tab cannot wipe the others.

    Text answers pass through the glossary on the way in: captured as terms for
    an ordinary property, checked against the defined set for an enumerated one
    — which is refused *before* anything is deleted, so a rejected answer
    leaves the element saying what it said before.
    """
    by_key = await _definitions_by_key(db, organization_id)

    for key, value in answers.items():
        definition = by_key.get(key)
        if definition is None:
            continue

        if target_kind == properties.NODE and key == properties.PARTICIPANTS:
            await _write_participant(db, target_id, value, organization_id)
            continue

        entries = _as_entries(definition, value)
        terms = [
            await _through_glossary(db, definition, entry, organization_id)
            for entry in entries
        ]

        entries, terms = _without_aliases(entries, terms)

        await db.execute(
            delete(ElementPropertyValue).where(
                ElementPropertyValue.target_kind == target_kind,
                ElementPropertyValue.target_id == target_id,
                ElementPropertyValue.definition_id == definition.id,
            )
        )

        for position, (entry, term) in enumerate(zip(entries, terms)):
            db.add(
                ElementPropertyValue(
                    target_kind=target_kind,
                    target_id=target_id,
                    definition_id=definition.id,
                    position=position,
                    glossary_value_id=term.id if term is not None else None,
                    **_coerce(definition, entry),
                )
            )

    await db.flush()


def _without_aliases(entries: list, terms: list) -> tuple[list, list]:
    """Answer with each term's own name, and with each term once.

    "APO" typed where "SAP APO" is on the list means SAP APO.
    """
    kept_entries, kept_terms, seen = [], [], set()
    for entry, term in zip(entries, terms):
        if term is not None:
            if term.id in seen:
                continue
            seen.add(term.id)
            if str(entry).strip().lower() != term.value.lower():
                entry = term.value
        kept_entries.append(entry)
        kept_terms.append(term)
    return kept_entries, kept_terms


def _is_vocabulary(definition: PropertyDefinition) -> bool:
    """Whether answers to this property are terms rather than measurements."""
    return definition.value_type in (properties.TEXT, properties.TEXT_LIST)


async def _through_glossary(
    db: AsyncSession,
    definition: PropertyDefinition,
    entry,
    organization_id: uuid.UUID,
):
    """The glossary term one answer is, capturing or checking as the definition asks."""
    if not _is_vocabulary(definition):
        return None

    spoken = str(entry).strip()
    if not spoken:
        return None

    if definition.enumerated:
        term = await glossary_service.find(
            db, organization_id, definition.key, spoken
        )
        if term is None:
            raise NotInGlossary(definition.label, spoken)
        return term

    return await glossary_service.capture(
        db, organization_id, definition.key, spoken
    )


def _as_entries(definition: PropertyDefinition, value) -> list:
    """The values to store for one property: a list property may hold several."""
    if value is None:
        return []
    if definition.value_type == properties.TEXT_LIST:
        entries = value if isinstance(value, list) else [value]
        return [entry for entry in entries if str(entry).strip()]
    if isinstance(value, str) and not value.strip():
        return []
    return [value]


async def _write_participant(
    db: AsyncSession, node_id: uuid.UUID, value, organization_id: uuid.UUID
) -> None:
    """Write Participants where the lanes read it.

    A node has one lane, so the first entry wins if several are given. The
    others are not lost — Roadmap 06's coupling is one participant per
    activity, and a step genuinely done by two people is a modelling question
    (two activities, or a lane for the pair) rather than something to resolve
    silently here.

    Captured into the glossary like any other text answer, even though it is
    stored on the node: where a value lives is an implementation fact, and
    "typing a new participant creates a glossary entry" is a promise about all
    of them.
    """
    entries = value if isinstance(value, list) else [value]
    first = next((str(v).strip() for v in entries if v and str(v).strip()), None)

    node = await db.get(Node, node_id)
    if node is not None:
        await _move_to_lane(db, node, first)

    if first:
        await glossary_service.capture(
            db, organization_id, properties.PARTICIPANTS, first
        )


async def _move_to_lane(db: AsyncSession, node: Node, participant: str | None) -> None:
    """The lane coupling, for a participant written through the Details tab.

    A lane *is* a participant, and the canvas moves a node the moment one is
    typed on it. Writing the same fact here and leaving the node where it sat
    would make the two separately true — the one thing the coupling exists to
    prevent. Same rules as the canvas: an existing lane is reused by exact
    name, a new name creates a lane at the bottom, and the move changes the
    node's row while leaving its column — when it happens — alone.

    The whole form is saved at once, so most saves repeat the participant that
    was already there. Those are not a move, and must not disturb the diagram.
    """
    unchanged = (node.participant or "").strip() == (participant or "")
    if not participant:
        if not unchanged:
            node.participant = None
            node.swimlane_id = None
        return

    grid = await lanes_service.load_grid(db, node.map_id)
    height_before = grid.lane_height()
    lane = await lanes_service.lane_for(db, grid, participant)
    node.participant = participant
    if node.swimlane_id == lane.id:
        return

    node.swimlane_id = lane.id
    lanes_service.settle(grid, [node], height_before)


def cycle_time(answers: dict) -> float | None:
    """Work plus wait, in minutes, from a set of answers."""
    return properties.cycle_time(
        answers.get(properties.WORK_TIME), answers.get(properties.WAIT_TIME)
    )


async def clear(db: AsyncSession, target_kind: str, target_id: uuid.UUID) -> None:
    """Forget everything this element answered. Used when it is deleted."""
    await db.execute(
        delete(ElementPropertyValue).where(
            ElementPropertyValue.target_kind == target_kind,
            ElementPropertyValue.target_id == target_id,
        )
    )


# -------------------------------------------------- property administration

#: What an organisation may define for itself. Text carries vocabulary and
#: Number carries measurements; the richer predefined types (dates, durations,
#: fixed choices) stay curated, because each brings behaviour — sorting,
#: summing, a fixed set — that a custom definition cannot describe yet.
CUSTOM_VALUE_TYPES = (properties.TEXT, properties.NUMBER)

CUSTOM_GROUP = "Custom"


def _key_from(label: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")
    return slug[:40] or "property"


async def _unclaimed_key(
    db: AsyncSession, organization_id: uuid.UUID, label: str
) -> str:
    """A key no definition this organisation can see already answers to.

    Checked against the global set as well as its own: answers are keyed by
    key, and a custom "participants" would shadow the predefined one in every
    dialog rather than sit alongside it.
    """
    taken = {
        definition.key
        for definition in await db.scalars(
            select(PropertyDefinition).where(
                (PropertyDefinition.organization_id.is_(None))
                | (PropertyDefinition.organization_id == organization_id)
            )
        )
    }

    taken.add(document.CATEGORY)  # the documents list lives beside the answers

    base = _key_from(label)
    key = base
    suffix = 2
    while key in taken:
        key = f"{base}_{suffix}"
        suffix += 1
    return key


async def create_custom(
    db: AsyncSession,
    organization_id: uuid.UUID,
    *,
    label: str,
    value_type: str,
    help_text: str | None = None,
    color: str | None = None,
    enumerated: bool = False,
) -> PropertyDefinition:
    """Define a new question for this organisation's Details tab."""
    if value_type not in CUSTOM_VALUE_TYPES:
        raise ValueError(
            f"A custom property is {' or '.join(CUSTOM_VALUE_TYPES)}, "
            f"not {value_type!r}."
        )

    last = await db.scalar(
        select(PropertyDefinition.order_index)
        .order_by(PropertyDefinition.order_index.desc())
        .limit(1)
    )

    definition = PropertyDefinition(
        key=await _unclaimed_key(db, organization_id, label),
        label=label.strip(),
        value_type=value_type,
        group_name=CUSTOM_GROUP,
        help_text=(help_text or "").strip() or None,
        color=(color or "").strip() or None,
        # Only a text property can be held to a vocabulary.
        enumerated=enumerated and value_type == properties.TEXT,
        order_index=(last or 0) + 1,
        organization_id=organization_id,
    )
    db.add(definition)
    await db.flush()
    return definition


def _custom_or_refuse(
    definition: PropertyDefinition, organization_id: uuid.UUID
) -> None:
    if definition.organization_id != organization_id:
        raise NotEditable(
            "The predefined properties are shared; hide this one instead of "
            "changing it."
        )


async def update_custom(
    db: AsyncSession,
    definition: PropertyDefinition,
    organization_id: uuid.UUID,
    changes: dict,
) -> PropertyDefinition:
    """Change a custom definition. The key never changes — answers hang off it."""
    _custom_or_refuse(definition, organization_id)

    if changes.get("label"):
        definition.label = str(changes["label"]).strip()
    if "help_text" in changes:
        definition.help_text = (changes["help_text"] or "").strip() or None
    if "color" in changes:
        definition.color = (changes["color"] or "").strip() or None
    if "enumerated" in changes:
        definition.enumerated = (
            bool(changes["enumerated"]) and definition.value_type == properties.TEXT
        )

    await db.flush()
    return definition


async def delete_custom(
    db: AsyncSession, definition: PropertyDefinition, organization_id: uuid.UUID
) -> None:
    """Withdraw a custom question. Its answers cascade away with it."""
    _custom_or_refuse(definition, organization_id)
    await db.delete(definition)
    await db.flush()


async def set_hidden(
    db: AsyncSession,
    organization_id: uuid.UUID,
    definition: PropertyDefinition,
    hidden: bool,
) -> None:
    """Stop (or start again) asking one question, org-wide.

    Works on custom definitions too — an organisation may want a property out
    of the dialogs without throwing away every answer, which is what deleting
    it would do.
    """
    existing = await db.scalar(
        select(HiddenProperty).where(
            HiddenProperty.organization_id == organization_id,
            HiddenProperty.definition_id == definition.id,
        )
    )

    if hidden and existing is None:
        db.add(
            HiddenProperty(
                organization_id=organization_id, definition_id=definition.id
            )
        )
        await db.flush()
    if not hidden and existing is not None:
        await db.delete(existing)
        await db.flush()
