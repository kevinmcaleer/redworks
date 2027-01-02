"""What each step does to documents: reading it, and writing it down."""
import uuid
from collections.abc import Iterable

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import GlossaryValue, NodeDocument, document as vocabulary
from app.schemas.document import StepDocument
from app.services import glossary as glossary_service


async def read(
    db: AsyncSession, node_ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, list[StepDocument]]:
    """The documents of each step that has any, in the order they were added."""
    rows = await db.execute(
        select(NodeDocument, GlossaryValue.value)
        .join(GlossaryValue, GlossaryValue.id == NodeDocument.document_id)
        .where(NodeDocument.node_id.in_(list(node_ids)))
        .order_by(NodeDocument.node_id, NodeDocument.position, NodeDocument.id)
    )
    found: dict[uuid.UUID, list[StepDocument]] = {}
    for row, name in rows:
        found.setdefault(row.node_id, []).append(
            StepDocument(
                document_id=row.document_id, name=name,
                action=row.action, status=row.status,
            )
        )
    return found


async def _document_id(
    db: AsyncSession, organization_id: uuid.UUID, entry: StepDocument
) -> uuid.UUID:
    """The document an entry means, adding it to the list if it is new.

    The id wins over the name, so a save from a page opened before a rename
    does not bring the old name back.
    """
    if entry.document_id is not None:
        known = await db.get(GlossaryValue, entry.document_id)
        if (
            known is not None
            and known.organization_id == organization_id
            and known.category == vocabulary.CATEGORY
        ):
            return known.id
    term = await glossary_service.capture(
        db, organization_id, vocabulary.CATEGORY, entry.name
    )
    return term.id


async def write(
    db: AsyncSession,
    organization_id: uuid.UUID,
    node_id: uuid.UUID,
    entries: Iterable[StepDocument],
) -> None:
    """Make these the documents of a step. The same thing said twice counts once."""
    await db.execute(delete(NodeDocument).where(NodeDocument.node_id == node_id))
    said: set[tuple[uuid.UUID, str]] = set()
    for entry in entries:
        document_id = await _document_id(db, organization_id, entry)
        if (document_id, entry.action) in said:
            continue
        db.add(
            NodeDocument(
                node_id=node_id, document_id=document_id, action=entry.action,
                status=entry.status, position=len(said),
            )
        )
        said.add((document_id, entry.action))
    await db.flush()
