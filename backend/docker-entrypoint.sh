#!/bin/sh
# Bring the schema up to date, then start the server.
#
# Watchtower replaces this container with nobody at the keyboard, so new code
# has to be able to migrate for itself. If a migration fails the server does
# not start: the container restarts and the error is in its logs, rather than
# new code serving requests against an old schema.
set -e

alembic upgrade head
exec "$@"
