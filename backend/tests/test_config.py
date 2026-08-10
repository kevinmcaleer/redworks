"""Settings construction — no database required."""
from app.config import Settings


def base_settings(**overrides) -> Settings:
    values = {
        "database_user": "alice",
        "database_password": "s3cret",
        "secret_key": "k",
    }
    values.update(overrides)
    return Settings(**values)


def test_database_url_is_built_from_parts():
    settings = base_settings(
        database_host="db.example.com", database_port=5555, database_name="rw"
    )

    assert settings.database_url == "postgresql://alice:s3cret@db.example.com:5555/rw"


def test_async_database_url_uses_asyncpg():
    settings = base_settings(database_host="h", database_port=1, database_name="d")

    assert settings.async_database_url.startswith("postgresql+asyncpg://")


def test_credentials_with_reserved_characters_are_quoted():
    """The real deployment's username contains a colon, which would otherwise
    terminate the userinfo section of the URL."""
    settings = base_settings(database_user="Hd4AZn:NlSpH", database_password="p@ss/w:rd")

    url = settings.database_url
    assert "Hd4AZn%3ANlSpH" in url
    assert "p%40ss%2Fw%3Ard" in url
    assert url.count("@") == 1, "unescaped @ would break host parsing"


def test_cors_origins_are_split_and_stripped():
    settings = base_settings(cors_origins="http://a.test , http://b.test")

    assert settings.cors_origins_list == ["http://a.test", "http://b.test"]


def test_single_cors_origin():
    settings = base_settings(cors_origins="http://only.test")

    assert settings.cors_origins_list == ["http://only.test"]


def test_defaults_match_the_documented_deployment(monkeypatch):
    """These are class-level defaults, so the environment must not colour them.
    CI points DATABASE_HOST and friends at its own Postgres, and without this
    the assertions below would read that back instead of the defaults."""
    for var in ("DATABASE_HOST", "DATABASE_PORT", "DATABASE_NAME"):
        monkeypatch.delenv(var, raising=False)

    settings = base_settings()

    assert settings.database_host == "192.168.2.3"
    assert settings.database_port == 5433
    assert settings.database_name == "redworks"
    assert settings.jwt_algorithm == "HS256"
