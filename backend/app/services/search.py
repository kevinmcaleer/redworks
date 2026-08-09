"""Account-wide search: names, labels, descriptions, property values, documentation.

Postgres full-text over expression indexes (migration 014). Four sources are
searched separately — the maps themselves, their elements, their milestones,
their documented property values — because *where* a term matched is part of
the answer: "Finance" as a blueprint name and "Finance" as a Participant value
are different findings.

Permission-aware by construction: every hit resolves to a map, and maps in
spaces the caller cannot see are filtered before anything is returned. A
search result that leaked the existence of a hidden blueprint would be the
Library's access rule with a hole in it.
"""
import csv
import io
import uuid

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    ElementPropertyValue,
    Milestone,
    Node,
    ProcessMap,
    Space,
)
from app.services.spaces import SpaceAccess, subtree_ids


def _query(term: str):
    return func.websearch_to_tsquery("english", term)


def _vector(*columns):
    joined = columns[0]
    for column in columns[1:]:
        joined = joined + " " + column
    return func.to_tsvector("english", joined)


def _coalesced(column):
    return func.coalesce(column, "")


async def _matching_map_ids(
    db: AsyncSession, organization_id: uuid.UUID, term: str
) -> dict[uuid.UUID, set[str]]:
    """Map id -> which fields matched, across all four sources."""
    tsquery = _query(term)
    matched: dict[uuid.UUID, set[str]] = {}

    def note(map_id: uuid.UUID, field: str) -> None:
        matched.setdefault(map_id, set()).add(field)

    maps = await db.scalars(
        select(ProcessMap.id).where(
            ProcessMap.organization_id == organization_id,
            _vector(
                _coalesced(ProcessMap.name),
                _coalesced(ProcessMap.description),
                _coalesced(ProcessMap.documentation),
            ).op("@@")(tsquery),
        )
    )
    for map_id in maps:
        note(map_id, "blueprint")

    elements = await db.execute(
        select(Node.map_id)
        .join(ProcessMap, ProcessMap.id == Node.map_id)
        .where(
            ProcessMap.organization_id == organization_id,
            _vector(
                _coalesced(Node.label),
                _coalesced(Node.description),
                _coalesced(Node.documentation),
            ).op("@@")(tsquery),
        )
        .distinct()
    )
    for (map_id,) in elements:
        note(map_id, "element")

    milestones = await db.execute(
        select(Milestone.map_id)
        .join(ProcessMap, ProcessMap.id == Milestone.map_id)
        .where(
            ProcessMap.organization_id == organization_id,
            _vector(
                _coalesced(Milestone.name),
                _coalesced(Milestone.description),
                _coalesced(Milestone.documentation),
            ).op("@@")(tsquery),
        )
        .distinct()
    )
    for (map_id,) in milestones:
        note(map_id, "milestone")

    # Property values: node-borne values resolve through the node; the
    # participant column is a property value too (see migration 010).
    values = await db.execute(
        select(Node.map_id)
        .join(
            ElementPropertyValue,
            ElementPropertyValue.target_id == Node.id,
        )
        .join(ProcessMap, ProcessMap.id == Node.map_id)
        .where(
            ProcessMap.organization_id == organization_id,
            func.to_tsvector(
                "english", _coalesced(ElementPropertyValue.value_text)
            ).op("@@")(tsquery),
        )
        .distinct()
    )
    for (map_id,) in values:
        note(map_id, "property")

    participants = await db.execute(
        select(Node.map_id)
        .join(ProcessMap, ProcessMap.id == Node.map_id)
        .where(
            ProcessMap.organization_id == organization_id,
            func.to_tsvector("english", _coalesced(Node.participant)).op("@@")(
                tsquery
            ),
        )
        .distinct()
    )
    for (map_id,) in participants:
        note(map_id, "property")

    return matched


async def search(
    db: AsyncSession,
    access: SpaceAccess,
    term: str,
    *,
    types: set[str] | None = None,
    space_id: uuid.UUID | None = None,
    include_subspaces: bool = True,
    status: str | None = None,
    published: bool | None = None,
) -> list[dict]:
    """Everything the caller may see that says the term, with where it said it."""
    organization_id = access.membership.organization_id
    results: list[dict] = []

    scope: set[uuid.UUID] | None = None
    if space_id is not None:
        scope = subtree_ids(access, space_id) if include_subspaces else {space_id}

    if types is None or "blueprint" in types or "decision" in types:
        matched = await _matching_map_ids(db, organization_id, term)
        if matched:
            query = select(ProcessMap).where(ProcessMap.id.in_(matched))
            if status:
                query = query.where(ProcessMap.status == status)
            if published is True:
                query = query.where(ProcessMap.published_snapshot_id.is_not(None))
            elif published is False:
                query = query.where(ProcessMap.published_snapshot_id.is_(None))

            for process_map in await db.scalars(query):
                if not access.can_view(process_map.space_id):
                    continue
                if scope is not None and process_map.space_id not in scope:
                    continue
                kind = (
                    "decision"
                    if process_map.artifact_type == "decision"
                    else "blueprint"
                )
                if types is not None and kind not in types:
                    continue
                space = (
                    access.spaces.get(process_map.space_id)
                    if process_map.space_id
                    else None
                )
                results.append(
                    {
                        "artifact_type": kind,
                        "id": str(process_map.id),
                        "name": process_map.name,
                        "space_id": str(process_map.space_id)
                        if process_map.space_id
                        else None,
                        "space_name": space.name if space else None,
                        "matched_in": sorted(matched[process_map.id]),
                        "status": process_map.status,
                        "published": process_map.published_snapshot_id is not None,
                    }
                )

    if types is None or "space" in types:
        tsquery = _query(term)
        spaces = await db.scalars(
            select(Space).where(
                Space.organization_id == organization_id,
                _vector(
                    _coalesced(Space.name), _coalesced(Space.description)
                ).op("@@")(tsquery),
            )
        )
        for space in spaces:
            if not access.can_view(space.id):
                continue
            if scope is not None and space.id not in scope:
                continue
            if status == "archived" and not space.archived:
                continue
            results.append(
                {
                    "artifact_type": "space",
                    "id": str(space.id),
                    "name": space.name,
                    "space_id": str(space.parent_space_id)
                    if space.parent_space_id
                    else None,
                    "space_name": (
                        access.spaces[space.parent_space_id].name
                        if space.parent_space_id in access.spaces
                        else None
                    ),
                    "matched_in": ["space"],
                    "status": "archived" if space.archived else "active",
                    "published": None,
                }
            )

    results.sort(key=lambda entry: entry["name"].lower())
    return results


def as_csv(results: list[dict]) -> str:
    """The same results, as the file someone hands to a spreadsheet."""
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(
        ["artifact_type", "name", "space", "matched_in", "status", "published"]
    )
    for entry in results:
        writer.writerow(
            [
                entry["artifact_type"],
                entry["name"],
                entry["space_name"] or "",
                "; ".join(entry["matched_in"]),
                entry["status"],
                "" if entry["published"] is None else str(entry["published"]).lower(),
            ]
        )
    return out.getvalue()
