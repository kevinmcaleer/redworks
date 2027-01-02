"""The organisation's one list each of systems, roles and documents.

An entry *is* a glossary term: the steps already link to those, so the list a
person picks from and the answers on the maps cannot drift apart. What this
adds is the curation a list needs and a vocabulary does not — other names for
the same system, where it is in its life, where it is used, and renaming it
everywhere at once.
"""
import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    ElementPropertyValue,
    GlossaryValue,
    Node,
    NodeDocument,
    ProcessMap,
    Swimlane,
    document as documents,
    properties,
)
from app.services import glossary as glossary_service

#: What the API calls each list, and the property its entries answer.
CATEGORIES = {
    "systems": properties.SYSTEMS,
    "roles": properties.PARTICIPANTS,
    "documents": documents.CATEGORY,
}


class NameTaken(Exception):
    """Another entry already goes by that name or alias."""


@dataclass
class Use:
    """One step that names an entry."""

    map_id: uuid.UUID
    map_name: str
    node_id: uuid.UUID
    label: str


@dataclass
class Entry:
    term: GlossaryValue
    uses: list[Use] = field(default_factory=list)


async def browse(
    db: AsyncSession,
    organization_id: uuid.UUID,
    category: str,
    maps: Iterable[ProcessMap],
) -> list[Entry]:
    """Every entry by name, each with the steps on ``maps`` that use it."""
    terms = await db.scalars(
        select(GlossaryValue)
        .where(
            GlossaryValue.organization_id == organization_id,
            GlossaryValue.category == category,
        )
        .order_by(func.lower(GlossaryValue.value))
    )
    names = {process_map.id: process_map.name for process_map in maps}
    uses = await _uses(db, category, names)
    return [Entry(term, uses.get(_key(category, term), [])) for term in terms]


def _key(category: str, term: GlossaryValue):
    return term.value.lower() if category == properties.PARTICIPANTS else term.id


async def _uses(
    db: AsyncSession, category: str, map_names: dict[uuid.UUID, str]
) -> dict[object, list[Use]]:
    """Steps by entry. Roles live on the step itself, systems in its answers."""
    if category == properties.PARTICIPANTS:
        key = func.lower(func.trim(Node.participant))
        query = select(key, Node).where(Node.participant.is_not(None))
    elif category == documents.CATEGORY:
        # Once per step, however many things the step does to it.
        key = NodeDocument.document_id
        query = select(key, Node).join(NodeDocument, NodeDocument.node_id == Node.id).distinct()
    else:
        key = ElementPropertyValue.glossary_value_id
        query = (
            select(key, Node)
            .join(ElementPropertyValue, ElementPropertyValue.target_id == Node.id)
            .where(
                ElementPropertyValue.target_kind == properties.NODE,
                key.is_not(None),
            )
        )

    rows = await db.execute(
        query.where(Node.map_id.in_(map_names)).order_by(
            Node.map_id, Node.order_index, Node.id
        )
    )
    uses: dict[object, list[Use]] = {}
    for entry_key, node in rows:
        uses.setdefault(entry_key, []).append(
            Use(node.map_id, map_names[node.map_id], node.id, node.label or "")
        )
    return uses


async def update_entry(
    db: AsyncSession, term: GlossaryValue, changes: dict
) -> GlossaryValue:
    """Change an entry. A new name reaches every map that uses it."""
    name = (changes.get("name") or term.value).strip()
    aliases = _clean_aliases(changes.get("aliases", term.aliases), name)
    for spoken in (name, *aliases):
        await _ensure_free(db, term, spoken)

    if name != term.value:
        await _rename_everywhere(db, term, name)
        term.value = name
    term.aliases = aliases
    if changes.get("lifecycle"):
        term.lifecycle = changes["lifecycle"]
    if "description" in changes:
        term.description = (changes["description"] or "").strip() or None
    await db.flush()
    return term


def _clean_aliases(aliases: Iterable[str], name: str) -> list[str]:
    """Trimmed, each once, and never the entry's own name."""
    kept: dict[str, str] = {}
    for alias in aliases:
        cleaned = alias.strip()
        if cleaned and cleaned.lower() != name.lower():
            kept.setdefault(cleaned.lower(), cleaned)
    return list(kept.values())


async def _ensure_free(db: AsyncSession, term: GlossaryValue, spoken: str) -> None:
    with db.no_autoflush:
        holder = await glossary_service.find(
            db, term.organization_id, term.category, spoken, excluding=term.id
        )
    if holder is not None:
        raise NameTaken(f"“{spoken}” is already on the list, as {holder.value}.")


async def _rename_everywhere(db: AsyncSession, term: GlossaryValue, name: str) -> None:
    """Rewrite the answers that are this term.

    Each map touched moves on a version, so an editor holding the old name has
    to reread before saving rather than writing it back.
    """
    if term.category == properties.PARTICIPANTS:
        await _rename_role(db, term, name)
        return
    if term.category == documents.CATEGORY:
        return  # steps point at the entry itself, so there is nothing to rewrite
    await db.execute(
        update(ElementPropertyValue)
        .where(ElementPropertyValue.glossary_value_id == term.id)
        .values(value_text=name)
    )
    touched = (
        select(Node.map_id)
        .join(ElementPropertyValue, ElementPropertyValue.target_id == Node.id)
        .where(ElementPropertyValue.glossary_value_id == term.id)
    )
    await _bump_versions(db, touched)


async def _rename_role(db: AsyncSession, term: GlossaryValue, name: str) -> None:
    own_maps = select(ProcessMap.id).where(
        ProcessMap.organization_id == term.organization_id
    )
    says_role = func.lower(func.trim(Node.participant)) == term.value.lower()
    is_lane = func.lower(func.trim(Swimlane.name)) == term.value.lower()
    touched = list(
        await db.scalars(
            select(Node.map_id)
            .where(Node.map_id.in_(own_maps), says_role)
            .distinct()
        )
    )
    await db.execute(
        update(Node)
        .where(Node.map_id.in_(own_maps), says_role)
        .values(participant=name)
    )
    await db.execute(
        update(Swimlane)
        .where(Swimlane.map_id.in_(own_maps), is_lane)
        .values(name=name)
    )
    was = term.value.lower()
    for process_map in await db.scalars(
        select(ProcessMap).where(ProcessMap.id.in_(touched))
    ):
        process_map.lane_order = [
            name if role.strip().lower() == was else role
            for role in process_map.lane_order
        ]
    await db.flush()
    await _bump_versions(db, touched)


async def _bump_versions(db: AsyncSession, map_ids) -> None:
    await db.execute(
        update(ProcessMap)
        .where(ProcessMap.id.in_(map_ids))
        .values(version=ProcessMap.version + 1)
    )
