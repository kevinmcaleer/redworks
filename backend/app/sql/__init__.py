"""Loader for SQL kept in ``.sql`` files.

CLAUDE.md requires SQL to live in ``.sql`` files rather than inline strings, so
statements are readable, diffable and reusable by tooling like psql. Everything
the API needs today is expressible through the ORM; this module exists so the
first raw query has an obvious home rather than becoming an inline string.

Usage::

    from app.sql import load_sql

    await db.execute(text(load_sql("map_search")), {"term": "finance"})
"""
from functools import lru_cache
from pathlib import Path

SQL_DIR = Path(__file__).parent


@lru_cache
def load_sql(name: str) -> str:
    """Return the contents of ``<name>.sql``.

    Cached because query text never changes at runtime. Raises FileNotFoundError
    with the searched path rather than a bare KeyError, so a typo is obvious.
    """
    path = SQL_DIR / f"{name}.sql"
    if not path.is_file():
        available = sorted(p.stem for p in SQL_DIR.glob("*.sql"))
        raise FileNotFoundError(
            f"No SQL file {path}. Available: {', '.join(available) or 'none'}"
        )
    return path.read_text(encoding="utf-8")
