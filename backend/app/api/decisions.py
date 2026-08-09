"""Decision artifacts over HTTP: tables, evaluation, task linkage."""
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_membership, get_owned_map, get_writable_map
from app.database import get_db
from app.models import Node, ProcessMap, User, revision_kinds
from app.models.membership import OrganizationMember
from app.api.deps import get_current_user
from app.services import decisions as decisions_service
from app.services import revisions as revisions_service

router = APIRouter()


class TableColumn(BaseModel):
    id: str | None = None
    label: str = Field(default="", max_length=255)
    input_node_id: str | None = None


class TableRule(BaseModel):
    considerations: dict[str, str] = Field(default_factory=dict)
    conclusion: str = Field(default="", max_length=2000)
    is_exception: bool = False


class TableWrite(BaseModel):
    name: str = Field(default="", max_length=255)
    output_name: str = Field(default="Conclusion", max_length=255)
    columns: list[TableColumn] = Field(default_factory=list)
    rules: list[TableRule] = Field(default_factory=list)


class EvaluateRequest(BaseModel):
    inputs: dict[str, str] = Field(default_factory=dict)


class LinksWrite(BaseModel):
    decision_map_ids: list[uuid.UUID] = Field(default_factory=list)


async def _node_on_map(
    db: AsyncSession, process_map: ProcessMap, node_id: uuid.UUID
) -> Node:
    node = await db.get(Node, node_id)
    if node is None or node.map_id != process_map.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such element on this map.")
    return node


def _table_json(table, rules) -> dict:
    return {
        "node_id": str(table.node_id),
        "name": table.name,
        "output_name": table.output_name,
        "columns": table.columns,
        "rules": [
            {
                "id": str(rule.id),
                "considerations": rule.considerations,
                "conclusion": rule.conclusion,
                "is_exception": rule.is_exception,
            }
            for rule in rules
        ],
    }


@router.get("/{map_id}/decisions/{node_id}/table")
async def read_table(
    node_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> dict:
    await _node_on_map(db, process_map, node_id)
    found = await decisions_service.table_for(db, node_id)
    if found is None:
        return {"table": None}
    table, rules = found
    return {"table": _table_json(table, rules)}


@router.put("/{map_id}/decisions/{node_id}/table")
async def write_table(
    node_id: uuid.UUID,
    payload: TableWrite,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    node = await _node_on_map(db, process_map, node_id)
    try:
        table, rules = await decisions_service.set_table(
            db,
            process_map,
            node,
            name=payload.name,
            output_name=payload.output_name,
            columns=[column.model_dump() for column in payload.columns],
            rules=[rule.model_dump() for rule in payload.rules],
        )
    except decisions_service.NotADecision as refused:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, str(refused)
        ) from refused

    await revisions_service.record(
        db, process_map.id, user, revision_kinds.DETAILS_UPDATED,
        target_kind="node", target_id=node.id, target_label=node.label,
        detail=f"Decision table updated on '{node.label or 'decision'}'",
    )
    return {"table": _table_json(table, rules)}


@router.post("/{map_id}/decisions/{node_id}/table/evaluate")
async def evaluate_table(
    node_id: uuid.UUID,
    payload: EvaluateRequest,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """The documented contract, runnable: main rows first-match, exceptions as else."""
    await _node_on_map(db, process_map, node_id)
    found = await decisions_service.table_for(db, node_id)
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This decision has no table.")
    _table, rules = found
    return decisions_service.evaluate(rules, payload.inputs)


# ------------------------------------------------------------- task linkage


@router.get("/{map_id}/nodes/{node_id}/decisions")
async def read_task_decisions(
    node_id: uuid.UUID,
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    await _node_on_map(db, process_map, node_id)
    return [
        {"map_id": str(decision.id), "name": decision.name}
        for decision in await decisions_service.links_for_node(db, node_id)
    ]


@router.put("/{map_id}/nodes/{node_id}/decisions")
async def write_task_decisions(
    node_id: uuid.UUID,
    payload: LinksWrite,
    process_map: ProcessMap = Depends(get_writable_map),
    db: AsyncSession = Depends(get_db),
    membership: OrganizationMember = Depends(get_membership),
    user: User = Depends(get_current_user),
) -> list[dict]:
    node = await _node_on_map(db, process_map, node_id)
    try:
        decisions = await decisions_service.set_links(
            db, membership.organization_id, node, payload.decision_map_ids
        )
    except decisions_service.NotADecision as refused:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, str(refused)
        ) from refused

    await revisions_service.record(
        db, process_map.id, user, revision_kinds.DETAILS_UPDATED,
        target_kind="node", target_id=node.id, target_label=node.label,
        detail=f"Decisions linked on '{node.label or 'task'}'",
    )
    return [
        {"map_id": str(decision.id), "name": decision.name}
        for decision in decisions
    ]


@router.get("/{map_id}/used-by-tasks")
async def read_used_by(
    process_map: ProcessMap = Depends(get_owned_map),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    """Which Decision tasks, in which processes, make this decision."""
    return [
        {
            "map_id": str(parent.id),
            "map_name": parent.name,
            "node_id": str(node.id),
            "node_label": node.label,
        }
        for parent, node in await decisions_service.used_by(db, process_map.id)
    ]
