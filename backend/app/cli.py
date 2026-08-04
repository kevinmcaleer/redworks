"""Jobs that are run on purpose rather than on a request.

Currently one: clearing attachments whose element has been deleted, and files
that no attachment row points at. Deliberately not a cascade — the attachment
target is polymorphic, so the database cannot cascade for us, and hooking every
element delete would put file IO inside every canvas save, where a slow disk
becomes a slow save and a failed unlink becomes a failed save.

    python -m app.cli sweep-attachments --dry-run
    python -m app.cli sweep-attachments

See design/deployment_tasks.md for where this belongs in a deployment.
"""
import argparse
import asyncio
import logging

from app.database import async_session
from app.services import attachments as attachments_service

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger("redworks.cli")


async def sweep_attachments(dry_run: bool) -> int:
    async with async_session() as db:
        result = await attachments_service.sweep(db, dry_run=dry_run)
        if not dry_run:
            await db.commit()

    verb = "would remove" if dry_run else "removed"
    logger.info(
        "%s %d attachment row(s) whose element has gone and %d file(s) nothing points at",
        verb,
        result.rows_removed,
        result.files_removed,
    )
    return result.rows_removed + result.files_removed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="app.cli", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)

    sweep = commands.add_parser(
        "sweep-attachments",
        help="Delete attachment rows whose element has gone, and stray files",
    )
    sweep.add_argument(
        "--dry-run",
        action="store_true",
        help="Report what would be deleted without deleting it",
    )

    args = parser.parse_args(argv)
    if args.command == "sweep-attachments":
        asyncio.run(sweep_attachments(args.dry_run))
    return 0


if __name__ == "__main__":  # pragma: no cover - exercised through main()
    raise SystemExit(main())
