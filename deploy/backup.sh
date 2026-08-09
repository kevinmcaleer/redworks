#!/usr/bin/env bash
#
# Back up the Redworks database.
#
#   ./deploy/backup.sh                  # write a timestamped dump to ./backups
#   ./deploy/backup.sh /path/to/dir     # ...somewhere else
#
# Uses the custom format (-Fc), which restores selectively and compresses,
# rather than a plain SQL file. Runs pg_dump inside the db container so no
# client tooling is needed on the host.
set -euo pipefail

BACKUP_DIR="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/backups}"
COMPOSE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

cd "$COMPOSE_DIR"

# shellcheck disable=SC1091
[ -f .env ] && set -a && . ./.env && set +a

DB_NAME="${DATABASE_NAME:-redworks}"
DB_USER="${DATABASE_USER:-redworks}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="${BACKUP_DIR}/redworks-${STAMP}.dump"

mkdir -p "$BACKUP_DIR"

echo "Backing up ${DB_NAME} to ${TARGET}"
docker compose exec -T db pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > "$TARGET"

# A dump that cannot be listed is not a backup. Checking now beats discovering
# it during a restore.
if ! docker compose exec -T db pg_restore --list < "$TARGET" > /dev/null 2>&1; then
    echo "ERROR: the dump is not readable by pg_restore — not keeping it" >&2
    rm -f "$TARGET"
    exit 1
fi

SIZE="$(du -h "$TARGET" | cut -f1)"
echo "Wrote ${TARGET} (${SIZE}), verified readable"

# Keep the last 14. Adjust to taste — the point is that this does not grow
# without bound and quietly fill the disk.
KEEP=14
ls -1t "${BACKUP_DIR}"/redworks-*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r old; do
    echo "Removing old backup ${old}"
    rm -f "$old"
done
