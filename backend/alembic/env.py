from logging.config import fileConfig

from sqlalchemy import engine_from_config, pool

from alembic import context

from app.config import get_settings
from app.database import Base
import app.models  # noqa: F401 — registers every model on Base.metadata

config = context.config

settings = get_settings()
# Escape % for configparser interpolation
db_url = settings.database_url.replace("%", "%%")
config.set_main_option("sqlalchemy.url", db_url)

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata

# The full-text indexes are expression indexes, written as raw SQL in
# migration 014 because SQLAlchemy's metadata cannot express them. Autogenerate
# reflects them out of the database, finds nothing in the metadata to match,
# and proposes dropping and recreating them — every single run, whether or not
# anything changed. Excluding them by name is what makes an autogenerate
# comparison mean something.
#
# The cost is that a change to one of these definitions will not be detected;
# it has to be written by hand. That was already true, since they are raw SQL.
UNCOMPARABLE_INDEXES = frozenset(
    {"ix_maps_fts", "ix_nodes_fts", "ix_property_values_fts"}
)


def include_object(obj, name, type_, reflected, compare_to) -> bool:
    """Whether autogenerate should consider this object at all."""
    return not (type_ == "index" and name in UNCOMPARABLE_INDEXES)


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        include_object=include_object,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            include_object=include_object,
        )

        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
