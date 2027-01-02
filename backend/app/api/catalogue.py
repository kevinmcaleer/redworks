"""Systems, roles and documents, over HTTP.

Anyone in the organisation may add to a list: the person who knows a system
exists is the one mapping the step that uses it, and stopping to ask an
administrator is how a map ends up without it.
"""
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_membership, get_verified_user, require_editor
from app.database import get_db
from app.models import GlossaryValue, User, glossary as vocabulary, roles
from app.models.membership import OrganizationMember
from app.schemas.catalogue import (
    CatalogueEntryCreate,
    CatalogueEntryRead,
    CatalogueEntryUpdate,
    UseRead,
)
from app.services import catalogue as catalogue_service
from app.services import glossary as glossary_service
from app.services import spaces as spaces_service

router = APIRouter()

Kind = Literal["systems", "roles", "documents"]


def _read_model(entry: catalogue_service.Entry) -> CatalogueEntryRead:
    term = entry.term
    return CatalogueEntryRead(
        id=term.id,
        name=term.value,
        aliases=term.aliases,
        lifecycle=term.lifecycle,
        description=term.description,
        added_while_mapping=term.visibility_status == vocabulary.WHEN_USED,
        uses=[UseRead(**vars(use)) for use in entry.uses],
    )


async def _browse(
    db: AsyncSession, membership: OrganizationMember, kind: Kind
) -> list[catalogue_service.Entry]:
    # A viewer reads published versions, and these are the working copies.
    maps = (
        []
        if membership.role == roles.VIEWER
        else await spaces_service.visible_maps(db, membership)
    )
    return await catalogue_service.browse(
        db, membership.organization_id, catalogue_service.CATEGORIES[kind], maps
    )


async def _read_one(
    db: AsyncSession, membership: OrganizationMember, kind: Kind, term: GlossaryValue
) -> CatalogueEntryRead:
    entries = await _browse(db, membership, kind)
    return _read_model(next(e for e in entries if e.term.id == term.id))


@router.get("/{kind}", response_model=list[CatalogueEntryRead])
async def list_entries(
    kind: Kind,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> list[CatalogueEntryRead]:
    return [_read_model(entry) for entry in await _browse(db, membership, kind)]


@router.post(
    "/{kind}", response_model=CatalogueEntryRead, status_code=status.HTTP_201_CREATED
)
async def add_entry(
    kind: Kind,
    payload: CatalogueEntryCreate,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    _user: User = Depends(get_verified_user),
) -> CatalogueEntryRead:
    """Add a system, a role or a document.

    A name already on the list, or an alias of one, answers with that entry:
    two people adding "SAP APO" have agreed, not collided.
    """
    category = catalogue_service.CATEGORIES[kind]
    term = await glossary_service.capture(
        db, membership.organization_id, category, payload.name
    )
    if not payload.while_mapping:
        await glossary_service.keep(db, term)
    return await _read_one(db, membership, kind, term)


@router.put("/{kind}/{entry_id}", response_model=CatalogueEntryRead)
async def update_entry(
    kind: Kind,
    entry_id: uuid.UUID,
    payload: CatalogueEntryUpdate,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(require_editor),
) -> CatalogueEntryRead:
    term = await db.get(GlossaryValue, entry_id)
    if (
        term is None
        or term.organization_id != membership.organization_id
        or term.category != catalogue_service.CATEGORIES[kind]
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That is not on the list.")

    changes = payload.model_dump(exclude_unset=True)
    if changes.get("aliases") is None:
        changes.pop("aliases", None)
    try:
        await catalogue_service.update_entry(db, term, changes)
    except catalogue_service.NameTaken as taken:
        raise HTTPException(status.HTTP_409_CONFLICT, str(taken)) from taken
    changed = await _read_one(db, membership, kind, term)
    await db.commit()  # before the answer, so that reading again finds it
    return changed
