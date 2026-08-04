"""The Details dialog, over HTTP.

Everything hangs off a map — ``/maps/{map_id}/details/{target_kind}/{id}`` —
because that is where permission is decided. A target id on its own would be
enough to read another organisation's documentation, so every route resolves
the target *through* the map and refuses one that does not belong to it.
"""
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_owned_map, get_writable_map
from app.database import get_db
from app.models import Attachment, ProcessMap, User
from app.models.attachment import FILE
from app.schemas import (
    AttachmentRead,
    DetailsRead,
    DetailsUpdate,
    LinkCreate,
    ProblemCreate,
    ProblemRead,
    ProblemUpdate,
    PropertyDefinitionRead,
    QuotaRead,
)
from app.services import attachments as attachments_service
from app.services import details as details_service
from app.services import properties as properties_service

router = APIRouter()

#: Definitions are not per map, and a route under ``/maps`` would be matched by
#: ``/maps/{map_id}`` first — "property-definitions" is not a uuid, so it would
#: 422 rather than resolve. Its own prefix, then.
definitions_router = APIRouter()


@definitions_router.get("", response_model=list[PropertyDefinitionRead])
async def list_property_definitions(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(get_current_user),
) -> list:
    """The questions the Details tab asks, so the client need not hardcode them.

    Roadmap 11 lets an organisation add its own; a client reading this list
    rather than a list of its own gets those for free.
    """
    return await properties_service.definitions(db)


async def _resolved(
    db: AsyncSession, process_map: ProcessMap, target_kind: str, target_id: uuid.UUID
):
    try:
        return await details_service.resolve(db, process_map, target_kind, target_id)
    except details_service.UnknownTarget as unknown:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(unknown)) from unknown


@router.get("/{map_id}/details/{target_kind}/{target_id}", response_model=DetailsRead)
async def read_details(
    target_kind: str,
    target_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Properties, problems, documentation and attachments in one round trip.

    One request because the dialog opens all at once, and four would be four
    chances for one tab to show something the others contradict.
    """
    await _resolved(db, process_map, target_kind, target_id)
    return await details_service.read(db, process_map, target_kind, target_id)


@router.put("/{map_id}/details/{target_kind}/{target_id}", response_model=DetailsRead)
async def write_details(
    target_kind: str,
    target_id: uuid.UUID,
    payload: DetailsUpdate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> dict:
    await _resolved(db, process_map, target_kind, target_id)
    given = payload.model_fields_set

    await details_service.write(
        db,
        process_map,
        target_kind,
        target_id,
        answers=payload.properties,
        documentation=payload.documentation,
        documentation_given="documentation" in given,
    )
    return await details_service.read(db, process_map, target_kind, target_id)


# ------------------------------------------------------------- problems


@router.post(
    "/{map_id}/details/{target_kind}/{target_id}/problems",
    response_model=ProblemRead,
    status_code=status.HTTP_201_CREATED,
)
async def add_problem(
    target_kind: str,
    target_id: uuid.UUID,
    payload: ProblemCreate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ProblemRead:
    await _resolved(db, process_map, target_kind, target_id)
    problem = await details_service.add_problem(
        db,
        process_map,
        target_kind,
        target_id,
        title=payload.title,
        description=payload.description,
        severity=payload.severity,
        frequency=payload.frequency,
        created_by=user.id,
    )
    return ProblemRead(**details_service.problem_json(problem))


@router.put("/{map_id}/problems/{problem_id}", response_model=ProblemRead)
async def update_problem(
    problem_id: uuid.UUID,
    payload: ProblemUpdate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> ProblemRead:
    problem = await _problem_on_map(db, process_map, problem_id)
    updated = await details_service.update_problem(
        db, problem, payload.model_dump(exclude_unset=True)
    )
    return ProblemRead(**details_service.problem_json(updated))


@router.delete("/{map_id}/problems/{problem_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_problem(
    problem_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Response:
    problem = await _problem_on_map(db, process_map, problem_id)
    await db.delete(problem)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _problem_on_map(db: AsyncSession, process_map: ProcessMap, problem_id: uuid.UUID):
    from app.models import ImprovementArea

    problem = await db.get(ImprovementArea, problem_id)
    if problem is None or problem.map_id != process_map.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such problem on this map.")
    return problem


# ----------------------------------------------------------- attachments


@router.get("/{map_id}/attachments/quota", response_model=QuotaRead)
async def read_quota(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> QuotaRead:
    """How much room this organisation has left, so the client can say so."""
    room = await attachments_service.quota(db, process_map.organization_id)
    return QuotaRead(
        used_bytes=room.used, limit_bytes=room.limit, remaining_bytes=room.remaining
    )


@router.post(
    "/{map_id}/details/{target_kind}/{target_id}/attachments",
    response_model=AttachmentRead,
    status_code=status.HTTP_201_CREATED,
)
async def upload_attachment(
    target_kind: str,
    target_id: uuid.UUID,
    file: UploadFile = File(...),
    embedded: bool = Form(default=False),
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> AttachmentRead:
    """Store a file against this element.

    A quota refusal comes back as 413 with the numbers in it: "no room" is not
    something a person can act on, and "you have used 512MB of 512MB" is.
    """
    await _resolved(db, process_map, target_kind, target_id)
    content = await file.read()

    try:
        attachment = await attachments_service.add_file(
            db,
            organization_id=process_map.organization_id,
            target_kind=target_kind,
            target_id=target_id,
            filename=file.filename or "upload",
            content=content,
            content_type=file.content_type,
            uploaded_by=user.id,
            embedded=embedded,
        )
    except (attachments_service.QuotaExceeded, attachments_service.FileTooLarge) as refused:
        raise HTTPException(
            status.HTTP_413_CONTENT_TOO_LARGE, str(refused)
        ) from refused

    return AttachmentRead(**details_service.attachment_json(attachment))


@router.post(
    "/{map_id}/details/{target_kind}/{target_id}/links",
    response_model=AttachmentRead,
    status_code=status.HTTP_201_CREATED,
)
async def add_link(
    target_kind: str,
    target_id: uuid.UUID,
    payload: LinkCreate,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> AttachmentRead:
    """Most process documentation already lives somewhere else."""
    await _resolved(db, process_map, target_kind, target_id)
    attachment = await attachments_service.add_link(
        db,
        organization_id=process_map.organization_id,
        target_kind=target_kind,
        target_id=target_id,
        name=payload.name,
        url=payload.url,
        uploaded_by=user.id,
    )
    return AttachmentRead(**details_service.attachment_json(attachment))


@router.get("/{map_id}/attachments/{attachment_id}/content")
async def download_attachment(
    attachment_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> FileResponse:
    attachment = await _attachment_in_org(db, process_map, attachment_id)
    if attachment.kind != FILE or not attachment.stored_name:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That attachment is a link.")

    path = attachments_service.path_for(attachment.stored_name)
    if not path.exists():
        # The row says there is a file and there is not. Honest 404 rather than
        # a 500: the sweep is what clears rows like this.
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That file is no longer stored.")

    return FileResponse(
        path,
        media_type=attachment.content_type or "application/octet-stream",
        filename=attachment.name,
    )


@router.delete(
    "/{map_id}/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_attachment(
    attachment_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
) -> Response:
    attachment = await _attachment_in_org(db, process_map, attachment_id)
    await attachments_service.remove(db, attachment)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _attachment_in_org(
    db: AsyncSession, process_map: ProcessMap, attachment_id: uuid.UUID
) -> Attachment:
    attachment = await db.get(Attachment, attachment_id)
    if attachment is None or attachment.organization_id != process_map.organization_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such attachment.")
    return attachment
