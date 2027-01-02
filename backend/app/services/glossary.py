"""Capturing, offering and curating the organisation's vocabulary.

The glossary is written as a side effect of documenting: every text answer is
captured into the category named after its property, and the type-ahead offers
those terms back the next time anyone types in that field. Capture and suggest
are the two halves of one loop, and both live here so they cannot drift.

Numbers, dates and durations are never captured. They are measurements, not
vocabulary — a glossary entry "42" would be noise in every suggestion list and
say nothing about how the organisation talks.
"""
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    ElementPropertyValue,
    GlossaryValue,
    Node,
    NodeDocument,
    ProcessMap,
    document as documents,
    glossary as vocabulary,
    properties,
)


class DuplicateTerm(Exception):
    """The category already holds this value (case-insensitively)."""


class TermInUse(Exception):
    """Steps depend on this term, so it cannot be taken away."""


async def find(
    db: AsyncSession,
    organization_id: uuid.UUID,
    category: str,
    value: str,
    *,
    excluding: uuid.UUID | None = None,
) -> GlossaryValue | None:
    """The existing term this value names, by its name or an alias of it.

    Case-insensitive. A name wins over somebody else's alias.
    """
    spoken = value.strip().lower()
    alias = func.jsonb_array_elements_text(GlossaryValue.aliases).column_valued("alias")
    is_name = func.lower(GlossaryValue.value) == spoken
    is_alias = select(alias).where(func.lower(alias) == spoken).exists()
    return await db.scalar(
        select(GlossaryValue)
        .where(
            GlossaryValue.organization_id == organization_id,
            GlossaryValue.category == category,
            GlossaryValue.id.is_distinct_from(excluding),
            is_name | is_alias,
        )
        .order_by(is_name.desc())
        .limit(1)
    )


async def capture(
    db: AsyncSession, organization_id: uuid.UUID, category: str, value: str
) -> GlossaryValue | None:
    """Make sure a typed value exists as a term, and return it.

    The first-seen casing wins: retyping "finance" when "Finance" exists finds
    the existing entry rather than creating a second, which is the whole point
    of having a glossary at all.
    """
    cleaned = value.strip()
    if not cleaned:
        return None

    existing = await find(db, organization_id, category, cleaned)
    if existing is not None:
        return existing

    term = GlossaryValue(
        organization_id=organization_id,
        category=category,
        value=cleaned,
        visibility_status=vocabulary.WHEN_USED,
    )
    db.add(term)
    await db.flush()
    return term


async def keep(db: AsyncSession, term: GlossaryValue) -> None:
    """Hold on to a term whether or not anything uses it yet."""
    if term.visibility_status == vocabulary.WHEN_USED:
        term.visibility_status = vocabulary.ALWAYS
        await db.flush()


async def capture_participants(
    db: AsyncSession, organization_id: uuid.UUID, spoken) -> None:
    """Capture every participant a save mentioned.

    The Details dialog is not the only place a participant gets typed — lanes
    and the discovery outline both write them — and "typing a new participant
    creates a glossary entry" is a promise about all of them.
    """
    seen: set[str] = set()
    for value in spoken:
        cleaned = (value or "").strip()
        if cleaned and cleaned.lower() not in seen:
            seen.add(cleaned.lower())
            await capture(db, organization_id, properties.PARTICIPANTS, cleaned)


async def create(
    db: AsyncSession,
    organization_id: uuid.UUID,
    category: str,
    value: str,
    *,
    description: str | None = None,
    visibility_status: str = vocabulary.ALWAYS,
) -> GlossaryValue:
    """An admin adds a term deliberately, ahead of anyone using it.

    Defaults to always-visible because that is what adding ahead of use means —
    a hand-added term with ``when_used`` visibility would not appear anywhere
    until someone happened to type it, which is indistinguishable from the add
    having failed.
    """
    cleaned = value.strip()
    if await find(db, organization_id, category, cleaned) is not None:
        raise DuplicateTerm(f"{cleaned!r} is already in this category.")

    term = GlossaryValue(
        organization_id=organization_id,
        category=category,
        value=cleaned,
        description=description,
        visibility_status=visibility_status
        if visibility_status in vocabulary.VISIBILITY_STATUSES
        else vocabulary.ALWAYS,
    )
    db.add(term)
    await db.flush()
    return term


async def update(
    db: AsyncSession,
    term: GlossaryValue,
    *,
    description: str | None = None,
    description_given: bool = False,
    visibility_status: str | None = None,
) -> GlossaryValue:
    if description_given:
        term.description = description or None
    if visibility_status in vocabulary.VISIBILITY_STATUSES:
        term.visibility_status = visibility_status
    await db.flush()
    return term


async def remove(db: AsyncSession, term: GlossaryValue) -> None:
    """Retract a term. Answers that were the term stay; their link goes NULL.

    A document has no text on the step to stay behind, so one that is in use is
    refused instead of quietly vanishing from every process.
    """
    if term.category == documents.CATEGORY:
        used = await used_counts(db, term.organization_id, [term])
        if used[term.id]:
            raise TermInUse(f"{term.value} is still on {used[term.id]} steps.")
    await db.delete(term)
    await db.flush()


async def used_counts(
    db: AsyncSession, organization_id: uuid.UUID, terms: list[GlossaryValue]
) -> dict[uuid.UUID, int]:
    """How many answers each term currently is.

    Three sources, matching the places answers live: value rows and documents
    link by id, and participants sit on the node column (see migration 010), so those are
    counted by matching the text within the organisation's maps.
    """
    counts: dict[uuid.UUID, int] = {term.id: 0 for term in terms}
    if not terms:
        return counts

    linked = await db.execute(
        select(ElementPropertyValue.glossary_value_id, func.count())
        .where(ElementPropertyValue.glossary_value_id.in_(counts))
        .group_by(ElementPropertyValue.glossary_value_id)
    )
    for term_id, count in linked:
        counts[term_id] = count

    on_steps = await db.execute(
        select(NodeDocument.document_id, func.count())
        .where(NodeDocument.document_id.in_(counts))
        .group_by(NodeDocument.document_id)
    )
    for term_id, count in on_steps:
        counts[term_id] += count

    participant_terms = {
        term.value.lower(): term.id
        for term in terms
        if term.category == properties.PARTICIPANTS
    }
    if participant_terms:
        spoken = await db.execute(
            select(func.lower(Node.participant), func.count())
            .join(ProcessMap, ProcessMap.id == Node.map_id)
            .where(
                ProcessMap.organization_id == organization_id,
                func.lower(Node.participant).in_(participant_terms),
            )
            .group_by(func.lower(Node.participant))
        )
        for value, count in spoken:
            counts[participant_terms[value]] += count

    return counts


def _preferred_first(term: GlossaryValue) -> tuple:
    return (
        0 if term.visibility_status == vocabulary.PREFERRED else 1,
        term.value.lower(),
    )


async def suggest(
    db: AsyncSession,
    organization_id: uuid.UUID,
    category: str,
    prefix: str = "",
    limit: int = 8,
) -> list[GlossaryValue]:
    """The terms to offer while someone types in one property field.

    Preferred terms sort first — that is the nudge toward the vocabulary the
    organisation wants. ``when_used`` terms are offered only while something
    still uses them; ``always`` and ``preferred`` are part of the vocabulary
    whether used yet or not.
    """
    query = select(GlossaryValue).where(
        GlossaryValue.organization_id == organization_id,
        GlossaryValue.category == category,
    )
    cleaned = prefix.strip()
    if cleaned:
        escaped = cleaned.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        query = query.where(GlossaryValue.value.ilike(f"%{escaped}%"))

    terms = list(await db.scalars(query.order_by(GlossaryValue.value)))

    when_used = [
        term for term in terms
        if term.visibility_status == vocabulary.WHEN_USED
    ]
    usage = await used_counts(db, organization_id, when_used)
    offered = [
        term for term in terms
        if term.visibility_status != vocabulary.WHEN_USED or usage.get(term.id, 0) > 0
    ]

    return sorted(offered, key=_preferred_first)[:limit]


async def allowed_values(
    db: AsyncSession, organization_id: uuid.UUID, category: str
) -> list[GlossaryValue]:
    """The whole set for an enumerated property, preferred terms first."""
    terms = await db.scalars(
        select(GlossaryValue).where(
            GlossaryValue.organization_id == organization_id,
            GlossaryValue.category == category,
        )
    )
    return sorted(terms, key=_preferred_first)


async def browse(
    db: AsyncSession, organization_id: uuid.UUID
) -> list[tuple[GlossaryValue, int]]:
    """Every term the organisation has, with how many answers each one is."""
    terms = list(
        await db.scalars(
            select(GlossaryValue)
            .where(GlossaryValue.organization_id == organization_id)
            .order_by(GlossaryValue.category, GlossaryValue.value)
        )
    )
    usage = await used_counts(db, organization_id, terms)
    return [(term, usage.get(term.id, 0)) for term in terms]
