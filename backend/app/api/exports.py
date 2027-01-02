"""Exports over HTTP: files out, in the formats stakeholders consume.

All GETs, all permission-checked by the same dependencies as every other
read: what you can open is exactly what you can export, and nothing more.
"""
import re
import uuid

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    get_current_organization_id,
    get_current_user,
    get_membership,
    get_owned_map,
    require_editor,
)
from app.database import get_db
from app.models import ProcessMap, User, revision_kinds
from app.models.membership import OrganizationMember
from app.services import bpmn as bpmn_service
from app.services import exports as exports_service
from app.services import generation as generation_service
from app.services import landscape as landscape_service
from app.services import revisions as revisions_service
from app.services import spaces as spaces_service

maps_router = APIRouter()
spaces_router = APIRouter()
glossary_router = APIRouter()

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _filename(name: str, extension: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9 _-]", "", name).strip() or "export"
    return f"{safe}.{extension}"


def _file(content: bytes, media_type: str, filename: str) -> Response:
    return Response(
        content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


async def get_drawn_map(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> ProcessMap:
    """A map whose diagram exists, for the formats that include it."""
    if process_map.artifact_type == "process":
        await generation_service.ensure_diagram(db, process_map)
    return process_map


@maps_router.get("/{map_id}/export/word")
async def export_word(
    include_diagram: bool = False,
    include_linked: bool = False,
    process_map: ProcessMap = Depends(get_drawn_map),
    db: AsyncSession = Depends(get_db),
) -> Response:
    content = await exports_service.to_word(
        db,
        process_map,
        include_diagram=include_diagram,
        include_linked=include_linked,
    )
    return _file(content, DOCX, _filename(process_map.name, "docx"))


@maps_router.get("/{map_id}/export/pdf")
async def export_pdf(
    include_diagram: bool = False,
    include_linked: bool = False,
    process_map: ProcessMap = Depends(get_drawn_map),
    db: AsyncSession = Depends(get_db),
) -> Response:
    content = await exports_service.to_pdf(
        db,
        process_map,
        include_diagram=include_diagram,
        include_linked=include_linked,
    )
    return _file(content, "application/pdf", _filename(process_map.name, "pdf"))


@maps_router.get("/{map_id}/export/excel")
async def export_excel(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> Response:
    content = await exports_service.to_excel(db, process_map)
    return _file(content, XLSX, _filename(process_map.name, "xlsx"))


@maps_router.get("/{map_id}/export/print")
async def export_print_pdf(
    page_size: str = Query(default="A4", pattern="^(A4|A3|Letter)$"),
    pages_wide: int = Query(default=1, ge=1, le=4),
    numbering: bool = True,
    include_linked: bool = False,
    process_map: ProcessMap = Depends(get_drawn_map),
    db: AsyncSession = Depends(get_db),
) -> Response:
    content = await exports_service.to_print_pdf(
        db,
        process_map,
        page_size=page_size,
        pages_wide=pages_wide,
        numbering=numbering,
        include_linked=include_linked,
    )
    return _file(
        content, "application/pdf", _filename(f"{process_map.name} diagram", "pdf")
    )


@maps_router.get("/{map_id}/export/bpmn")
async def export_bpmn(
    process_map: ProcessMap = Depends(get_drawn_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> Response:
    """BPMN 2.0 with Diagram Interchange and the Redworks extension namespace."""
    handovers = await landscape_service.handovers_of(db, membership, process_map.id)
    content = await bpmn_service.export_bpmn(db, process_map, handovers)
    return _file(content, "application/xml", _filename(process_map.name, "bpmn"))


@maps_router.post("/import/bpmn", status_code=status.HTTP_201_CREATED)
async def import_bpmn(
    file: UploadFile = File(...),
    space_id: uuid.UUID | None = Form(default=None),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(require_editor),
    user: User = Depends(get_current_user),
) -> dict:
    """One BPMN file becomes one new blueprint, with the normalization report."""
    if space_id is not None:
        access = await spaces_service.access_for(db, membership)
        if not access.can_blueprint(space_id):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                "Importing here needs the Blueprint Processes privilege.",
            )

    content = await file.read()
    try:
        imported = await bpmn_service.import_bpmn(
            db, membership.organization_id, user, content, space_id=space_id
        )
    except ValueError as broken:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, str(broken)
        ) from broken

    await revisions_service.record(
        db, imported.process_map.id, user, revision_kinds.MAP_CREATED,
        detail=f"Imported from BPMN: '{imported.process_map.name}'",
    )
    return {
        "map_id": str(imported.process_map.id),
        "name": imported.process_map.name,
        "report": imported.report,
    }


@spaces_router.get("/{space_id}/export")
async def export_space(
    space_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
) -> Response:
    """The whole-space inventory, subspaces rolled up — the compliance report."""
    access = await spaces_service.access_for(db, membership)
    space = await spaces_service.owned_space(
        db, membership.organization_id, space_id
    )
    if space is None or not access.can_view(space.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such space.")

    wanted = {
        candidate
        for candidate in spaces_service.subtree_ids(access, space.id)
        if access.can_view(candidate)
    }
    content = await exports_service.space_inventory(
        db, membership.organization_id, space, wanted
    )
    return _file(content, XLSX, _filename(f"{space.name} inventory", "xlsx"))


@glossary_router.get("/export")
async def export_glossary(
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_current_organization_id),
) -> Response:
    content = await exports_service.glossary_workbook(db, organization_id)
    return _file(content, XLSX, "glossary.xlsx")
