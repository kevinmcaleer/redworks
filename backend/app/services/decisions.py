"""Decision tables, their evaluation, and the links from Decision tasks.

The evaluation contract, documented once and tested: **main rows top-down,
first match wins; the exception rows are the else clause** — consulted, also
top-down, only when no main row matched. A consideration matches when its
text equals the supplied input, case-folded and trimmed; an empty
consideration is "don't care". No match anywhere concludes nothing, which is
an honest answer a default would only paper over.
"""
import uuid

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    DecisionRule,
    DecisionTable,
    Node,
    ProcessMap,
    TaskDecisionLink,
    node_kinds,
)


class NotADecision(Exception):
    """The target is not a decision element, or not a decision artifact."""


async def table_for(
    db: AsyncSession, node_id: uuid.UUID
) -> tuple[DecisionTable, list[DecisionRule]] | None:
    table = await db.scalar(
        select(DecisionTable).where(DecisionTable.node_id == node_id)
    )
    if table is None:
        return None
    rules = list(
        await db.scalars(
            select(DecisionRule)
            .where(DecisionRule.table_id == table.id)
            .order_by(DecisionRule.order_index, DecisionRule.id)
        )
    )
    return table, rules


async def set_table(
    db: AsyncSession,
    process_map: ProcessMap,
    node: Node,
    *,
    name: str,
    output_name: str,
    columns: list[dict],
    rules: list[dict],
) -> tuple[DecisionTable, list[DecisionRule]]:
    """Replace the node's table wholesale — a table is edited as one thing."""
    if node.kind != node_kinds.DECISION_KIND or node.subtype != node_kinds.DECISION:
        raise NotADecision("Only a decision element carries a decision table.")

    existing = await db.scalar(
        select(DecisionTable).where(DecisionTable.node_id == node.id)
    )
    if existing is not None:
        await db.execute(
            delete(DecisionRule).where(DecisionRule.table_id == existing.id)
        )
        table = existing
    else:
        table = DecisionTable(map_id=process_map.id, node_id=node.id)
        db.add(table)

    table.name = name.strip()
    table.output_name = output_name.strip() or "Conclusion"
    table.columns = [
        {
            "id": str(column.get("id") or uuid.uuid4()),
            "label": str(column.get("label", "")).strip(),
            "input_node_id": column.get("input_node_id"),
        }
        for column in columns
    ]
    await db.flush()

    stored: list[DecisionRule] = []
    for index, rule in enumerate(rules):
        row = DecisionRule(
            table_id=table.id,
            considerations={
                str(key): str(value)
                for key, value in (rule.get("considerations") or {}).items()
            },
            conclusion=str(rule.get("conclusion", "")),
            is_exception=bool(rule.get("is_exception", False)),
            order_index=index,
        )
        db.add(row)
        stored.append(row)
    await db.flush()
    return table, stored


def evaluate(rules: list[DecisionRule], inputs: dict) -> dict:
    """The documented contract: main rows first-match, exceptions as else."""

    def matches(rule: DecisionRule) -> bool:
        for column_id, expected in rule.considerations.items():
            wanted = expected.strip().lower()
            if not wanted:
                continue  # "don't care"
            given = str(inputs.get(column_id, "")).strip().lower()
            if given != wanted:
                return False
        return True

    for rule in rules:
        if not rule.is_exception and matches(rule):
            return {
                "conclusion": rule.conclusion,
                "matched_rule_id": str(rule.id),
                "used_exception": False,
            }
    for rule in rules:
        if rule.is_exception and matches(rule):
            return {
                "conclusion": rule.conclusion,
                "matched_rule_id": str(rule.id),
                "used_exception": True,
            }
    return {"conclusion": None, "matched_rule_id": None, "used_exception": False}


# ------------------------------------------------------------------- links


async def links_for_node(
    db: AsyncSession, node_id: uuid.UUID
) -> list[ProcessMap]:
    rows = await db.execute(
        select(ProcessMap)
        .join(TaskDecisionLink, TaskDecisionLink.decision_map_id == ProcessMap.id)
        .where(TaskDecisionLink.node_id == node_id)
        .order_by(ProcessMap.name)
    )
    return [process_map for (process_map,) in rows]


async def set_links(
    db: AsyncSession,
    organization_id: uuid.UUID,
    node: Node,
    decision_map_ids: list[uuid.UUID],
) -> list[ProcessMap]:
    """The decisions this Decision task makes — replaced as a set."""
    if node.kind != node_kinds.ACTIVITY or node.subtype != node_kinds.DECISION:
        raise NotADecision("Only a Decision task links to decision artifacts.")

    decisions: list[ProcessMap] = []
    for decision_id in decision_map_ids:
        decision = await db.get(ProcessMap, decision_id)
        if (
            decision is None
            or decision.organization_id != organization_id
            or decision.artifact_type != "decision"
        ):
            raise NotADecision("That is not a decision artifact in this organization.")
        decisions.append(decision)

    await db.execute(
        delete(TaskDecisionLink).where(TaskDecisionLink.node_id == node.id)
    )
    for decision in decisions:
        db.add(TaskDecisionLink(node_id=node.id, decision_map_id=decision.id))
    await db.flush()
    return decisions


async def used_by(
    db: AsyncSession, decision_map_id: uuid.UUID
) -> list[tuple[ProcessMap, Node]]:
    """Which Decision tasks, in which processes, make this decision."""
    rows = await db.execute(
        select(ProcessMap, Node)
        .join(Node, Node.map_id == ProcessMap.id)
        .join(TaskDecisionLink, TaskDecisionLink.node_id == Node.id)
        .where(TaskDecisionLink.decision_map_id == decision_map_id)
        .order_by(ProcessMap.name, Node.label)
    )
    return [(process_map, node) for process_map, node in rows]
