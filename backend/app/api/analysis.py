"""Analysis over HTTP: legends, Analyze overlays, playbacks.

Reading is for everyone the map is visible to — analysis is how a published
blueprint is *used* — with viewers served from the published snapshot exactly
as the other read surfaces do. Authoring is editor work, and the organisation
template legends are admin work.
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    get_current_organization_id,
    get_current_user,
    get_membership,
    get_owned_map,
    get_writable_map,
    require_admin,
)
from app.database import get_db
from app.models import (
    ColorLegend,
    Playback,
    ProcessMap,
    User,
    node_kinds,
    revision_kinds,
    roles,
)
from app.models.membership import OrganizationMember
from app.schemas.analysis import (
    AnalyzeRead,
    LegendRead,
    LegendWrite,
    PlaybackRead,
    PlaybackWrite,
)
from app.services import analyze as analyze_service
from app.services import legends as legends_service
from app.services import playbacks as playbacks_service
from app.services import properties as properties_service
from app.services import revisions as revisions_service
from app.services import snapshots as snapshots_service

router = APIRouter()
templates_router = APIRouter()


def _legend_model(legend: ColorLegend) -> LegendRead:
    return LegendRead(
        id=legend.id, map_id=legend.map_id, name=legend.name, entries=legend.entries
    )


# --------------------------------------------------------- legend templates


@templates_router.get("", response_model=list[LegendRead])
async def list_templates(
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
) -> list[LegendRead]:
    """The organisation's predefined legends, for the adopt menu."""
    return [
        _legend_model(legend)
        for legend in await legends_service.templates(db, organization_id)
    ]


@templates_router.post("", response_model=LegendRead, status_code=status.HTTP_201_CREATED)
async def create_template(
    payload: LegendWrite,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
    _admin=Depends(require_admin),
) -> LegendRead:
    legend = await legends_service.create_template(
        db, organization_id, payload.name, [entry.model_dump() for entry in payload.entries]
    )
    return _legend_model(legend)


async def _owned_template(
    db: AsyncSession, organization_id: uuid.UUID, legend_id: uuid.UUID
) -> ColorLegend:
    legend = await db.get(ColorLegend, legend_id)
    if (
        legend is None
        or legend.organization_id != organization_id
        or legend.map_id is not None
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such legend.")
    return legend


@templates_router.put("/{legend_id}", response_model=LegendRead)
async def update_template(
    legend_id: uuid.UUID,
    payload: LegendWrite,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
    _admin=Depends(require_admin),
) -> LegendRead:
    legend = await _owned_template(db, organization_id, legend_id)
    updated = await legends_service.update_template(
        db, legend, payload.name, [entry.model_dump() for entry in payload.entries]
    )
    return _legend_model(updated)


@templates_router.delete("/{legend_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_template(
    legend_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
    _admin=Depends(require_admin),
) -> Response:
    legend = await _owned_template(db, organization_id, legend_id)
    await legends_service.remove(db, legend)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------- map legend


@router.get("/{map_id}/legend", response_model=LegendRead | None)
async def read_map_legend(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> LegendRead | None:
    """The blueprint's legend, or null when its colours are unexplained."""
    legend = await legends_service.for_map(db, process_map.id)
    return _legend_model(legend) if legend else None


@router.put("/{map_id}/legend", response_model=LegendRead)
async def set_map_legend(
    payload: LegendWrite,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> LegendRead:
    legend = await legends_service.set_for_map(
        db,
        process_map.organization_id,
        process_map.id,
        payload.name,
        [entry.model_dump() for entry in payload.entries],
    )
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.MAP_UPDATED,
        detail=f"Colour legend set: '{legend.name}'",
    )
    return _legend_model(legend)


@router.delete("/{map_id}/legend", status_code=status.HTTP_204_NO_CONTENT)
async def clear_map_legend(
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    await legends_service.clear_for_map(db, process_map.id)
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.MAP_UPDATED,
        detail="Colour legend removed",
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------------ analyze


@router.get("/{map_id}/analyze", response_model=AnalyzeRead)
async def read_analyze(
    published: bool = False,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> dict:
    """Per-attribute totals and per-element values, for the overlay sidebar."""
    if published or membership.role == roles.VIEWER:
        snapshot = await snapshots_service.published_snapshot(db, process_map)
        if snapshot is None:
            raise HTTPException(
                status.HTTP_404_NOT_FOUND, "This blueprint has never been published."
            )
        view = snapshots_service.materialize(process_map, snapshot)
        definitions = await properties_service.definitions(
            db, process_map.organization_id
        )
        activities = [
            node for node in view.nodes if node.kind == node_kinds.ACTIVITY
        ]
        return analyze_service.build(definitions, view.answers, activities)

    return await analyze_service.read(db, process_map)


# ---------------------------------------------------------------- playbacks


def _playback_model(playback: Playback) -> PlaybackRead:
    return PlaybackRead(
        id=str(playback.id),
        name=playback.name,
        description=playback.description,
        steps=list((playback.path or {}).get("steps", [])),
        order_index=playback.order_index,
    )


@router.get("/{map_id}/playbacks", response_model=list[PlaybackRead])
async def list_playbacks(
    published: bool = False,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> list[PlaybackRead]:
    """The blueprint's playbacks — the published snapshot's, for viewers."""
    if published or membership.role == roles.VIEWER:
        snapshot = await snapshots_service.published_snapshot(db, process_map)
        if snapshot is None:
            raise HTTPException(
                status.HTTP_404_NOT_FOUND, "This blueprint has never been published."
            )
        view = snapshots_service.materialize(process_map, snapshot)
        return [
            PlaybackRead(
                id=f"published-{index}",
                name=entry["name"],
                description=entry.get("description"),
                steps=list((entry.get("path") or {}).get("steps", [])),
                order_index=entry.get("order_index", index),
            )
            for index, entry in enumerate(view.playbacks)
        ]

    return [
        _playback_model(playback)
        for playback in await playbacks_service.for_map(db, process_map.id)
    ]


@router.post(
    "/{map_id}/playbacks",
    response_model=PlaybackRead,
    status_code=status.HTTP_201_CREATED,
)
async def create_playback(
    payload: PlaybackWrite,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> PlaybackRead:
    try:
        playback = await playbacks_service.create(
            db,
            process_map,
            name=payload.name,
            description=payload.description,
            steps=payload.steps,
            created_by=user.id,
        )
    except playbacks_service.PlaybackLimit as full:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(full)) from full
    except playbacks_service.UnknownStep as bad:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(bad)) from bad

    await revisions_service.record(
        db, process_map.id, user, revision_kinds.MAP_UPDATED,
        detail=f"Playback created: '{playback.name}'",
    )
    return _playback_model(playback)


async def _playback_on_map(
    db: AsyncSession, process_map: ProcessMap, playback_id: uuid.UUID
) -> Playback:
    playback = await db.get(Playback, playback_id)
    if playback is None or playback.map_id != process_map.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such playback.")
    return playback


@router.put("/{map_id}/playbacks/{playback_id}", response_model=PlaybackRead)
async def update_playback(
    playback_id: uuid.UUID,
    payload: PlaybackWrite,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> PlaybackRead:
    playback = await _playback_on_map(db, process_map, playback_id)
    try:
        updated = await playbacks_service.update(
            db,
            process_map,
            playback,
            name=payload.name,
            description=payload.description,
            description_given=True,
            steps=payload.steps,
        )
    except playbacks_service.UnknownStep as bad:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(bad)) from bad

    await revisions_service.record(
        db, process_map.id, user, revision_kinds.MAP_UPDATED,
        detail=f"Playback updated: '{updated.name}'",
    )
    return _playback_model(updated)


@router.delete(
    "/{map_id}/playbacks/{playback_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_playback(
    playback_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    playback = await _playback_on_map(db, process_map, playback_id)
    name = playback.name
    await playbacks_service.remove(db, playback)
    await revisions_service.record(
        db, process_map.id, user, revision_kinds.MAP_UPDATED,
        detail=f"Playback deleted: '{name}'",
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
