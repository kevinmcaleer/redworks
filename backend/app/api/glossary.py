"""The glossary, over HTTP.

Reading is for everyone — the type-ahead fires on every property field, and a
vocabulary only the admin could see would not shape how anyone types. Curation
(adding ahead of use, descriptions, visibility, removal) is admin work.
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_organization_id, require_admin
from app.database import get_db
from app.models import GlossaryValue, glossary as vocabulary
from app.schemas import (
    GlossaryValueCreate,
    GlossaryValueRead,
    GlossaryValueUpdate,
    SuggestionRead,
)
from app.services import glossary as glossary_service

router = APIRouter()


def _read_model(term: GlossaryValue, used: int) -> GlossaryValueRead:
    return GlossaryValueRead(
        id=term.id,
        category=term.category,
        value=term.value,
        description=term.description,
        visibility_status=term.visibility_status,
        used_count=used,
    )


@router.get("", response_model=list[GlossaryValueRead])
async def browse_glossary(
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
) -> list[GlossaryValueRead]:
    """Every term the organisation has, with how many answers each one is."""
    return [
        _read_model(term, used)
        for term, used in await glossary_service.browse(db, organization_id)
    ]


@router.get("/suggest", response_model=list[SuggestionRead])
async def suggest_terms(
    category: str = Query(min_length=1, max_length=50),
    q: str = Query(default="", max_length=255),
    # Type-ahead wants a handful; an enumerated select wants the whole set.
    limit: int = Query(default=8, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
) -> list[SuggestionRead]:
    """What the type-ahead offers while someone types. Preferred terms first."""
    terms = await glossary_service.suggest(db, organization_id, category, q, limit)
    return [
        SuggestionRead(
            value=term.value,
            description=term.description,
            preferred=term.visibility_status == vocabulary.PREFERRED,
        )
        for term in terms
    ]


@router.post("", response_model=GlossaryValueRead, status_code=status.HTTP_201_CREATED)
async def add_term(
    payload: GlossaryValueCreate,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
    _admin=Depends(require_admin),
) -> GlossaryValueRead:
    """Add a term ahead of use — how an enumerated property's set is built."""
    if payload.visibility_status not in vocabulary.VISIBILITY_STATUSES:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"Visibility must be one of {', '.join(vocabulary.VISIBILITY_STATUSES)}.",
        )
    try:
        term = await glossary_service.create(
            db,
            organization_id,
            payload.category,
            payload.value,
            description=payload.description,
            visibility_status=payload.visibility_status,
        )
    except glossary_service.DuplicateTerm as duplicate:
        raise HTTPException(status.HTTP_409_CONFLICT, str(duplicate)) from duplicate
    return _read_model(term, 0)


async def _owned_term(
    db: AsyncSession, organization_id: uuid.UUID, term_id: uuid.UUID
) -> GlossaryValue:
    term = await db.get(GlossaryValue, term_id)
    if term is None or term.organization_id != organization_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such glossary term.")
    return term


@router.put("/{term_id}", response_model=GlossaryValueRead)
async def update_term(
    term_id: uuid.UUID,
    payload: GlossaryValueUpdate,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
    _admin=Depends(require_admin),
) -> GlossaryValueRead:
    term = await _owned_term(db, organization_id, term_id)
    if (
        payload.visibility_status is not None
        and payload.visibility_status not in vocabulary.VISIBILITY_STATUSES
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"Visibility must be one of {', '.join(vocabulary.VISIBILITY_STATUSES)}.",
        )

    given = payload.model_fields_set
    updated = await glossary_service.update(
        db,
        term,
        description=payload.description,
        description_given="description" in given,
        visibility_status=payload.visibility_status,
    )
    counts = await glossary_service.used_counts(db, organization_id, [updated])
    return _read_model(updated, counts.get(updated.id, 0))


@router.delete("/{term_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_term(
    term_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
    _admin=Depends(require_admin),
) -> Response:
    """Retract a term. Answers that were the term stay; their link goes."""
    term = await _owned_term(db, organization_id, term_id)
    try:
        await glossary_service.remove(db, term)
    except glossary_service.TermInUse as used:
        raise HTTPException(status.HTTP_409_CONFLICT, str(used)) from used
    return Response(status_code=status.HTTP_204_NO_CONTENT)
