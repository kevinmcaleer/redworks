"""Tags: the labels artifacts are filed under.

Reuse over invention: typing a tag that exists (case-insensitively) attaches
the existing one, so "finance" and "Finance" stay one tag — the same rule the
glossary applies to vocabulary, for the same reason.
"""
import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ArtifactTag, Tag

MAP: str = "map"
SPACE: str = "space"

# Ordering by the raw name sorts by the server's collation, which puts
# "Finance" before "core" under C but after it under en_US — so the same tag
# list came back in a different order on a developer's Postgres than in CI.
# Folding case first makes the order a property of the data, not the server.
# Tag.name breaks ties so two spellings never swap between requests.
_alphabetical = func.lower(Tag.name)


async def suggest(
    db: AsyncSession, organization_id: uuid.UUID, prefix: str = "", limit: int = 10
) -> list[Tag]:
    query = select(Tag).where(Tag.organization_id == organization_id)
    cleaned = prefix.strip()
    if cleaned:
        escaped = cleaned.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        query = query.where(Tag.name.ilike(f"{escaped}%"))
    rows = await db.scalars(query.order_by(_alphabetical, Tag.name).limit(limit))
    return list(rows)


async def _get_or_create(
    db: AsyncSession, organization_id: uuid.UUID, name: str
) -> Tag:
    cleaned = name.strip()
    existing = await db.scalar(
        select(Tag).where(
            Tag.organization_id == organization_id,
            func.lower(Tag.name) == cleaned.lower(),
        )
    )
    if existing is not None:
        return existing
    tag = Tag(organization_id=organization_id, name=cleaned)
    db.add(tag)
    await db.flush()
    return tag


async def set_tags(
    db: AsyncSession,
    organization_id: uuid.UUID,
    target_kind: str,
    target_id: uuid.UUID,
    names: list[str],
) -> list[Tag]:
    """Make the artifact's tags exactly this set."""
    await db.execute(
        delete(ArtifactTag).where(
            ArtifactTag.target_kind == target_kind,
            ArtifactTag.target_id == target_id,
        )
    )

    tags = []
    seen: set[str] = set()
    for name in names:
        cleaned = name.strip()
        if not cleaned or cleaned.lower() in seen:
            continue
        seen.add(cleaned.lower())
        tag = await _get_or_create(db, organization_id, cleaned)
        db.add(
            ArtifactTag(tag_id=tag.id, target_kind=target_kind, target_id=target_id)
        )
        tags.append(tag)
    await db.flush()
    return tags


async def tags_for(
    db: AsyncSession, target_kind: str, target_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[str]]:
    """Tag names per artifact, for a whole listing in one query."""
    if not target_ids:
        return {}
    rows = await db.execute(
        select(ArtifactTag.target_id, Tag.name)
        .join(Tag, Tag.id == ArtifactTag.tag_id)
        .where(
            ArtifactTag.target_kind == target_kind,
            ArtifactTag.target_id.in_(target_ids),
        )
        .order_by(_alphabetical, Tag.name)
    )
    grouped: dict[uuid.UUID, list[str]] = {}
    for target_id, name in rows:
        grouped.setdefault(target_id, []).append(name)
    return grouped
