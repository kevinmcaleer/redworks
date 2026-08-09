"""Files and links hung off an element.

Two kinds, because process documentation lives in two places. Some of it is a
file someone has — a form, a screenshot of the screen everyone gets stuck on.
Most of it is already somewhere else — a policy in SharePoint, a runbook in a
wiki — and copying that in would create a second copy to go stale. So a named
hyperlink is a first-class attachment rather than something to paste into the
documentation text.

Three rules about files, all of them about the disk:

* **The stored name is never the uploaded name.** An uploaded filename can be
  anything at all, including something with a path in it, so the file on disk
  is a uuid and the name a person typed is only ever data in a column.
* **There is a quota, per organisation.** Disk is the one resource a
  documentation tool will happily fill, and the failure mode of not having one
  is the whole instance stopping rather than one upload being refused.
* **Rows and files can drift apart, so there is a sweep.** A row whose target
  has been deleted, and a file with no row, are both rubbish; neither is
  cleared as a side effect of something else, because deleting an upload is a
  thing that should happen on purpose.
"""
import logging
import uuid
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models import Attachment, Milestone, Node, ProcessMap, properties
from app.models.attachment import FILE, LINK

logger = logging.getLogger(__name__)

MEGABYTE = 1024 * 1024


def human_size(size: int) -> str:
    """A size somebody can act on.

    Whole megabytes are the wrong unit at both ends: a 5KB file reads as "0MB"
    and 1,048,479 bytes of a 1MB quota reads as "0MB used of 1MB", which tells
    a person nothing about why they were refused.
    """
    if size >= MEGABYTE:
        return f"{size / MEGABYTE:.1f}MB"
    # Just under a megabyte would otherwise read as "1024KB", which is both
    # true and confusing next to a quota measured in megabytes.
    if size >= 1000 * 1024:
        return f"{size / MEGABYTE:.1f}MB"
    if size >= 1024:
        return f"{size / 1024:.0f}KB"
    return f"{size} bytes"


class QuotaExceeded(Exception):
    """The organisation has no room for this file.

    Its own exception rather than an HTTP error because the service layer does
    not decide status codes, and because the API needs the numbers to say how
    much room is left rather than only that there is none.
    """

    def __init__(self, used: int, quota: int, needed: int) -> None:
        self.used = used
        self.quota = quota
        self.needed = needed
        super().__init__(
            f"This organisation has used {human_size(used)} of its "
            f"{human_size(quota)} attachment quota, so there is "
            f"{human_size(max(0, quota - used))} left and this file is "
            f"{human_size(needed)}."
        )


class FileTooLarge(Exception):
    def __init__(self, size: int, limit: int) -> None:
        self.size = size
        self.limit = limit
        super().__init__(
            f"That file is {human_size(size)}. The limit for one attachment "
            f"is {human_size(limit)}."
        )


def storage_root() -> Path:
    return Path(get_settings().attachments_path)


def path_for(stored_name: str) -> Path:
    """Where one file lives.

    Only ever called with a name this service generated, and the name is
    checked anyway: a stored name that is not a bare uuid means something has
    gone wrong upstream, and the cost of finding out that way is a traversal.
    """
    if "/" in stored_name or "\\" in stored_name or ".." in stored_name:
        raise ValueError(f"Refusing a stored name that is not a plain one: {stored_name!r}")
    return storage_root() / stored_name


async def used_bytes(db: AsyncSession, organization_id: uuid.UUID) -> int:
    """How much disk this organisation's uploads take up."""
    total = await db.scalar(
        select(func.coalesce(func.sum(Attachment.size_bytes), 0)).where(
            Attachment.organization_id == organization_id,
            Attachment.kind == FILE,
        )
    )
    return int(total or 0)


@dataclass(frozen=True)
class Quota:
    used: int
    limit: int

    @property
    def remaining(self) -> int:
        return max(0, self.limit - self.used)


async def quota(db: AsyncSession, organization_id: uuid.UUID) -> Quota:
    settings = get_settings()
    return Quota(
        used=await used_bytes(db, organization_id),
        limit=settings.attachments_quota_mb * MEGABYTE,
    )


async def add_file(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    target_kind: str,
    target_id: uuid.UUID,
    filename: str,
    content: bytes,
    content_type: str | None,
    uploaded_by: uuid.UUID | None,
    embedded: bool = False,
) -> Attachment:
    """Store a file and record it.

    The quota is checked before anything is written, so a refused upload leaves
    nothing behind — a half-written file that no row points at is exactly the
    rubbish the sweep exists to clear, and creating it deliberately would be
    rude.
    """
    settings = get_settings()
    size = len(content)

    limit = settings.attachments_max_file_mb * MEGABYTE
    if size > limit:
        raise FileTooLarge(size, limit)

    room = await quota(db, organization_id)
    if size > room.remaining:
        raise QuotaExceeded(room.used, room.limit, size)

    stored_name = f"{uuid.uuid4().hex}{_suffix(filename)}"
    destination = path_for(stored_name)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(content)

    attachment = Attachment(
        organization_id=organization_id,
        target_kind=target_kind,
        target_id=target_id,
        kind=FILE,
        name=_display_name(filename),
        stored_name=stored_name,
        content_type=content_type,
        size_bytes=size,
        embedded=embedded,
        uploaded_by=uploaded_by,
    )
    db.add(attachment)
    await db.flush()
    return attachment


def _suffix(filename: str) -> str:
    """The extension, kept so downloads open in the right thing.

    Taken from the last dot and length-capped: it is the only part of an
    uploaded name that reaches the disk, so it is the only part that has to be
    treated as hostile.
    """
    suffix = Path(filename or "").suffix.lower()
    return suffix if suffix.isascii() and len(suffix) <= 10 and suffix.isprintable() else ""


def _display_name(filename: str) -> str:
    return Path(filename or "").name[:255] or "Untitled file"


async def add_link(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    target_kind: str,
    target_id: uuid.UUID,
    name: str,
    url: str,
    uploaded_by: uuid.UUID | None,
) -> Attachment:
    attachment = Attachment(
        organization_id=organization_id,
        target_kind=target_kind,
        target_id=target_id,
        kind=LINK,
        name=(name or url)[:255],
        url=url,
        uploaded_by=uploaded_by,
    )
    db.add(attachment)
    await db.flush()
    return attachment


async def for_target(
    db: AsyncSession, target_kind: str, target_id: uuid.UUID
) -> list[Attachment]:
    rows = await db.scalars(
        select(Attachment)
        .where(Attachment.target_kind == target_kind, Attachment.target_id == target_id)
        .order_by(Attachment.created_at, Attachment.id)
    )
    return list(rows)


async def remove(db: AsyncSession, attachment: Attachment) -> None:
    """Delete the row, and the file it named.

    The file goes first. If deleting the row then failed, the sweep would find
    a row pointing at nothing and clear it; the other order would leave a file
    nobody could reach or account for, which is the version that quietly fills
    a disk.
    """
    if attachment.kind == FILE and attachment.stored_name:
        try:
            path_for(attachment.stored_name).unlink(missing_ok=True)
        except OSError:
            # Worth continuing: the row is the reference, and a file left
            # behind is what the sweep is for.
            logger.warning("Could not delete attachment file %s", attachment.stored_name)

    await db.delete(attachment)


@dataclass(frozen=True)
class SweepResult:
    rows_removed: int
    files_removed: int


async def sweep(db: AsyncSession, *, dry_run: bool = False) -> SweepResult:
    """Clear attachments whose target has gone, and files with no row.

    Deliberately a job rather than a cascade. The targets are polymorphic, so
    the database cannot cascade for us, and hooking every element delete would
    put file IO inside every canvas save — where a slow disk would become a
    slow save, and a failed unlink a failed save.

    ``dry_run`` reports what it would do, which is how you find out whether the
    answer is "three files" or "the whole directory" before it happens.
    """
    rows = list(await db.scalars(select(Attachment)))
    live_ids = {
        properties.NODE: set(await db.scalars(select(Node.id))),
        properties.MILESTONE: set(await db.scalars(select(Milestone.id))),
        properties.MAP: set(await db.scalars(select(ProcessMap.id))),
    }

    orphaned = [
        row for row in rows
        if row.target_id not in live_ids.get(row.target_kind, set())
    ]

    kept_files = {
        row.stored_name for row in rows
        if row.stored_name and row not in orphaned
    }

    stray_files = []
    root = storage_root()
    if root.exists():
        stray_files = [
            path for path in root.iterdir()
            if path.is_file() and path.name not in kept_files
        ]

    if dry_run:
        return SweepResult(rows_removed=len(orphaned), files_removed=len(stray_files))

    for row in orphaned:
        await remove(db, row)
    await db.flush()

    removed = 0
    for path in stray_files:
        try:
            path.unlink()
            removed += 1
        except OSError:
            logger.warning("Could not delete stray attachment file %s", path.name)

    return SweepResult(rows_removed=len(orphaned), files_removed=removed)
