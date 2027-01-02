"""Key documents: who creates, approves and files each one, and where."""
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_membership, get_owned_map, require_editor
from app.database import get_db
from app.models import roles
from app.models.membership import OrganizationMember
from app.schemas.document import DocumentRead, DocumentRegister, DocumentUpdate
from app.services import documents as documents_service

router = APIRouter()


@router.get("", response_model=DocumentRegister)
async def get_documents(
    map_id: uuid.UUID | None = None,
    published: bool = False,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> DocumentRegister:
    """Every document, and the steps of the processes the caller may see.

    ``map_id`` is the process being looked at. It matters only for a future
    state, which is not on the landscape: its steps are read in place of the
    ones it would replace.
    """
    instead = await get_owned_map(map_id, db, membership) if map_id else None
    documents = await documents_service.documents(db, membership.organization_id)
    phases, steps = await documents_service.usage(
        db,
        membership,
        {document.id for document in documents},
        published=published or membership.role == roles.VIEWER,
        instead=instead,
    )
    return DocumentRegister(
        can_edit=membership.allows(roles.EDITOR),
        documents=documents,
        phases=phases,
        steps=steps,
    )


@router.put("/{document_id}", response_model=DocumentRead)
async def update_document(
    document_id: uuid.UUID,
    payload: DocumentUpdate,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(require_editor),
) -> DocumentRead:
    term = await documents_service.owned(db, membership.organization_id, document_id)
    if term is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That document is not on the list.")
    changes = payload.model_dump(exclude_unset=True)
    for required in ("needs_approval", "ending"):
        if changes.get(required, "") is None:
            del changes[required]
    await documents_service.update(db, term, changes)
    changed = (await documents_service.describe(db, [term]))[0]
    await db.commit()  # before the answer, so that reading again finds it
    return changed
