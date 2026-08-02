#!/usr/bin/env bash
#
# Restore a Redworks backup, replacing the current database.
#
#   ./deploy/restore.sh backups/redworks-20260802T120000Z.dump
#
# DESTRUCTIVE: everything currently in the database is dropped. Requires
# confirmation unless FORCE=1.
set -euo pipefail

DUMP="${1:?usage: restore.sh <dump-file>}"
COMPOSE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

cd "$COMPOSE_DIR"

[ -f "$DUMP" ] || { echo "No such dump: $DUMP" >&2; exit 1; }

# shellcheck disable=SC1091
[ -f .env ] && set -a && . ./.env && set +a

DB_NAME="${DATABASE_NAME:-redworks}"
DB_USER="${DATABASE_USER:-redworks}"

if [ "${FORCE:-0}" != "1" ]; then
    echo "This REPLACES the contents of ${DB_NAME} with ${DUMP}."
    read -r -p "Type the database name to confirm: " reply
    [ "$reply" = "$DB_NAME" ] || { echo "Aborted."; exit 1; }
fi

# The backend holds connections that would block the restore, and would also
# serve half-restored data while it ran.
echo "Stopping the backend"
docker compose stop backend >/dev/null

echo "Restoring ${DUMP} into ${DB_NAME}"
# --clean --if-exists drops existing objects first, so this is a replacement
# rather than a merge. Ownership and privileges come from the target role.
docker compose exec -T db pg_restore \
    -U "$DB_USER" -d "$DB_NAME" \
    --clean --if-exists --no-owner --no-privileges \
    < "$DUMP"

echo "Starting the backend"
docker compose start backend >/dev/null

echo "Waiting for it to report healthy"
for _ in $(seq 1 40); do
    if [ "$(docker inspect --format '{{.State.Health.Status}}' redworks-backend-1 2>/dev/null)" = "healthy" ]; then
        echo "Restore complete."
        exit 0
    fi
    sleep 1
done

echo "WARNING: the backend did not report healthy — check 'docker compose logs backend'" >&2
exit 1
