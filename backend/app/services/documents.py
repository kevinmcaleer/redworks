"""The register of documents: what each one is, and every step that touches it.

One read feeds the matrix, the RACI, the document's own page and its life
cycle. They are all drawn by the page from this, the way the maps of the upper
levels are drawn from the landscape.
"""
import uuid
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    DocumentRole,
    DocumentSettings,
    GlossaryValue,
    Milestone,
    Node,
    ProcessMap,
    Snapshot,
    document as vocabulary,
    node_kinds,
    properties,
)
from app.models.membership import OrganizationMember
from app.schemas.document import (
    DocumentPhaseRead,
    DocumentRead,
    DocumentStepRead,
    RolePart,
    StepDocument,
)
from app.services import glossary as glossary_service
from app.services import landscape as landscape_service
from app.services import snapshots as snapshots_service
from app.services import step_documents as step_documents_service


@dataclass
class Outline:
    """One process, as far as its documents are concerned."""

    map_id: uuid.UUID
    phases: list[Milestone] = field(default_factory=list)
    nodes: list[Node] = field(default_factory=list)
    documents: dict[uuid.UUID, list[StepDocument]] = field(default_factory=dict)


# ------------------------------------------------------------- the documents


async def _terms(db: AsyncSession, organization_id: uuid.UUID) -> list[GlossaryValue]:
    rows = await db.scalars(
        select(GlossaryValue)
        .where(
            GlossaryValue.organization_id == organization_id,
            GlossaryValue.category == vocabulary.CATEGORY,
        )
        .order_by(func.lower(GlossaryValue.value))
    )
    return list(rows)


async def _roles(
    db: AsyncSession, document_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[RolePart]]:
    rows = await db.execute(
        select(DocumentRole, GlossaryValue.value)
        .join(GlossaryValue, GlossaryValue.id == DocumentRole.role_id)
        .where(DocumentRole.document_id.in_(document_ids))
        .order_by(func.lower(GlossaryValue.value))
    )
    parts: dict[uuid.UUID, list[RolePart]] = {}
    for row, role in rows:
        parts.setdefault(row.document_id, []).append(RolePart(role=role, part=row.part))
    return parts


async def describe(
    db: AsyncSession, terms: list[GlossaryValue]
) -> list[DocumentRead]:
    """Each document with its settings, and the parts given to roles by hand."""
    ids = [term.id for term in terms]
    settings = {
        row.document_id: row
        for row in await db.scalars(
            select(DocumentSettings).where(DocumentSettings.document_id.in_(ids))
        )
    }
    roles = await _roles(db, ids)

    def read_model(term: GlossaryValue) -> DocumentRead:
        row = settings.get(term.id)
        return DocumentRead(
            id=term.id,
            name=term.value,
            description=term.description,
            needs_approval=row.needs_approval if row else False,
            ending=row.ending if row else vocabulary.UNDECIDED,
            keep_for=row.keep_for if row else None,
            template_url=row.template_url if row else None,
            roles=roles.get(term.id, []),
        )

    return [read_model(term) for term in terms]


async def documents(
    db: AsyncSession, organization_id: uuid.UUID
) -> list[DocumentRead]:
    return await describe(db, await _terms(db, organization_id))


async def owned(
    db: AsyncSession, organization_id: uuid.UUID, document_id: uuid.UUID
) -> GlossaryValue | None:
    """A document by id, if it is one of this organisation's."""
    term = await db.get(GlossaryValue, document_id)
    if (
        term is None
        or term.organization_id != organization_id
        or term.category != vocabulary.CATEGORY
    ):
        return None
    return term


async def update(db: AsyncSession, term: GlossaryValue, changes: dict) -> None:
    """Change what is given, leaving the rest of the document as it was."""
    roles = changes.pop("roles", None)
    if changes:
        row = await db.get(DocumentSettings, term.id)
        if row is None:
            row = DocumentSettings(document_id=term.id)
            db.add(row)
        for name, value in changes.items():
            setattr(row, name, value)
    if roles is not None:
        await _replace_roles(db, term, [RolePart(**part) for part in roles])
    await db.flush()


async def _replace_roles(
    db: AsyncSession, term: GlossaryValue, parts: list[RolePart]
) -> None:
    await db.execute(delete(DocumentRole).where(DocumentRole.document_id == term.id))
    given: set[uuid.UUID] = set()
    for part in parts:
        role = await glossary_service.capture(
            db, term.organization_id, properties.PARTICIPANTS, part.role
        )
        if role.id in given:  # two names for one role
            continue
        given.add(role.id)
        db.add(DocumentRole(document_id=term.id, role_id=role.id, part=part.part))


# ----------------------------------------------------------------- the steps


async def _maps(
    db: AsyncSession, membership: OrganizationMember, instead: ProcessMap | None
) -> list[ProcessMap]:
    """The processes to read, with a future state standing in for its current one."""
    found = await landscape_service.processes(db, membership)
    if instead is None or instead in found:
        return found
    return [*(row for row in found if row.id != instead.current_state_id), instead]


async def _working_copies(db: AsyncSession, map_ids: list[uuid.UUID]) -> list[Outline]:
    outlines = {map_id: Outline(map_id) for map_id in map_ids}
    for phase in await db.scalars(
        select(Milestone)
        .where(Milestone.map_id.in_(map_ids))
        .order_by(Milestone.order_index, Milestone.created_at, Milestone.id)
    ):
        outlines[phase.map_id].phases.append(phase)
    for node in await db.scalars(
        select(Node)
        .where(Node.map_id.in_(map_ids), Node.kind == node_kinds.ACTIVITY)
        .order_by(Node.order_index, Node.created_at, Node.id)
    ):
        outlines[node.map_id].nodes.append(node)
    said = await step_documents_service.read(
        db, [node.id for outline in outlines.values() for node in outline.nodes]
    )
    for outline in outlines.values():
        outline.documents = said
    return list(outlines.values())


async def _published_versions(db: AsyncSession, maps: list[ProcessMap]) -> list[Outline]:
    by_snapshot = {
        row.published_snapshot_id: row for row in maps if row.published_snapshot_id
    }
    snapshots = await db.scalars(select(Snapshot).where(Snapshot.id.in_(by_snapshot)))
    outlines = []
    for snapshot in snapshots:
        process_map = by_snapshot[snapshot.id]
        view = snapshots_service.materialize(process_map, snapshot)
        outlines.append(
            Outline(
                map_id=process_map.id,
                phases=view.milestones,
                nodes=[n for n in view.nodes if n.kind == node_kinds.ACTIVITY],
                documents=view.documents,
            )
        )
    return outlines


def _in_reading_order(outline: Outline) -> Iterator[Node]:
    """Phase by phase, each step followed by the steps within it."""
    by_parent: dict[uuid.UUID | None, list[Node]] = {}
    for node in outline.nodes:
        by_parent.setdefault(node.parent_node_id, []).append(node)

    def walk(nodes: Iterable[Node]) -> Iterator[Node]:
        for node in nodes:
            yield node
            yield from walk(by_parent.get(node.id, []))

    for phase_id in [*(phase.id for phase in outline.phases), None]:
        yield from walk(
            node for node in by_parent.get(None, []) if node.milestone_id == phase_id
        )


def _steps(outline: Outline, known: set[uuid.UUID]) -> Iterator[DocumentStepRead]:
    for node in _in_reading_order(outline):
        for said in outline.documents.get(node.id, []):
            # A published version may name a document since taken off the list.
            if said.document_id not in known:
                continue
            yield DocumentStepRead(
                document_id=said.document_id,
                action=said.action,
                status=said.status,
                map_id=outline.map_id,
                node_id=node.id,
                label=node.label or "",
                role=(node.participant or "").strip() or None,
                phase_id=node.milestone_id,
            )


async def usage(
    db: AsyncSession,
    membership: OrganizationMember,
    known: set[uuid.UUID],
    *,
    published: bool,
    instead: ProcessMap | None = None,
) -> tuple[list[DocumentPhaseRead], list[DocumentStepRead]]:
    """Every phase, and every step that touches a document, process by process."""
    maps = await _maps(db, membership, instead)
    outlines = (
        await _published_versions(db, maps)
        if published
        else await _working_copies(db, [row.id for row in maps])
    )
    phases = [
        DocumentPhaseRead(id=phase.id, map_id=outline.map_id, name=phase.name)
        for outline in outlines
        for phase in outline.phases
    ]
    steps = [step for outline in outlines for step in _steps(outline, known)]
    return phases, steps
