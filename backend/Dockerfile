# syntax=docker/dockerfile:1

# uv is the project's package manager (CLAUDE.md), and its resolver is fast
# enough that a separate builder stage buys little here. What the stage split
# does buy is keeping build tooling out of the runtime image.
FROM python:3.13-slim AS builder

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy

# Dependencies are installed from the manifest alone so this layer is cached
# across source edits — the common case when iterating.
COPY pyproject.toml ./
RUN uv venv /opt/venv && \
    VIRTUAL_ENV=/opt/venv uv pip install --no-cache -r pyproject.toml


FROM python:3.13-slim AS runtime

# libpq for psycopg2, curl for the healthcheck below.
RUN apt-get update && \
    apt-get install --no-install-recommends -y libpq5 curl && \
    rm -rf /var/lib/apt/lists/*

# Never run as root: a container escape should not start from uid 0.
RUN useradd --create-home --uid 10001 redworks

# Uploaded attachments. Created here, owned by the app user, because Docker
# initialises an empty named volume from the image — including the ownership.
# Without this the mount arrives owned by root and every upload is a 500.
RUN mkdir -p /var/lib/redworks/attachments \
    && chown -R redworks:redworks /var/lib/redworks

WORKDIR /app
COPY --from=builder /opt/venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

COPY --chown=redworks:redworks alembic.ini ./
COPY --chown=redworks:redworks alembic ./alembic
COPY --chown=redworks:redworks app ./app

USER redworks
EXPOSE 8000

# Hits the app's own health endpoint, so the container is only "healthy" once
# FastAPI is actually serving — not merely once the process exists.
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS http://localhost:8000/health || exit 1

# Migrations are run by the compose entrypoint, not baked in here: an image
# that migrates on start would race itself when scaled past one replica.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
