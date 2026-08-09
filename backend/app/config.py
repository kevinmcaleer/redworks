from functools import lru_cache
from urllib.parse import quote_plus

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_host: str = "192.168.2.3"
    database_port: int = 5433
    database_name: str = "redworks"
    database_user: str
    database_password: str

    secret_key: str
    jwt_algorithm: str = "HS256"
    jwt_expiration_minutes: int = 30
    # bcrypt cost. The default is the sensible production setting; the test
    # suite lowers it, because ~50 real sign-ins at cost 12 is a minute of
    # deliberate slowness with nothing to show for it.
    bcrypt_rounds: int = 12

    # Sessions. The access token is a short-lived JWT in an httpOnly cookie;
    # the refresh token is an opaque value stored hashed so logout can truly
    # revoke it. See design/epic.md for why (issue #16).
    refresh_expiration_days: int = 14
    session_cookie_name: str = "redworks_access"
    refresh_cookie_name: str = "redworks_refresh"
    csrf_cookie_name: str = "redworks_csrf"
    csrf_header_name: str = "X-CSRF-Token"
    # Cookies are only sent over HTTPS unless this is switched off for local
    # development. Never disable it on a deployed instance.
    cookie_secure: bool = True
    cookie_samesite: str = "lax"
    cookie_domain: str = ""

    oauth_google_client_id: str = ""
    oauth_google_client_secret: str = ""
    oauth_microsoft_client_id: str = ""
    oauth_microsoft_client_secret: str = ""
    # Where the browser is sent back to after an OAuth round trip.
    frontend_base_url: str = "http://localhost:5173"

    # Mail. With no host configured, messages are logged instead of sent so a
    # developer can still complete verification and reset flows.
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = "Redworks <no-reply@redworks.local>"
    smtp_use_tls: bool = True

    require_email_verification: bool = True
    email_verification_expiry_hours: int = 48
    password_reset_expiry_hours: int = 2

    # Brute-force protection.
    login_max_attempts: int = 5
    login_attempt_window_minutes: int = 15
    login_lockout_minutes: int = 15
    signup_max_per_ip: int = 10
    reset_max_per_ip: int = 5

    # Attachments. The path is where uploaded files live; it has to be on
    # persistent storage and in the backup set, because the database holds only
    # the row describing a file, never the file itself. See
    # design/deployment_tasks.md.
    attachments_path: str = "/var/lib/redworks/attachments"
    #: Per organisation, in megabytes. A quota rather than none at all because
    #: disk is the one resource a documentation tool will happily fill.
    attachments_quota_mb: int = 512
    #: Per file. Well under the quota, so a single upload cannot exhaust it.
    attachments_max_file_mb: int = 25

    app_env: str = "development"
    log_level: str = "INFO"
    cors_origins: str = "http://localhost:3000,http://localhost:5173"

    @property
    def database_url(self) -> str:
        user = quote_plus(self.database_user)
        password = quote_plus(self.database_password)
        return (
            f"postgresql://{user}:{password}"
            f"@{self.database_host}:{self.database_port}/{self.database_name}"
        )

    @property
    def async_database_url(self) -> str:
        user = quote_plus(self.database_user)
        password = quote_plus(self.database_password)
        return (
            f"postgresql+asyncpg://{user}:{password}"
            f"@{self.database_host}:{self.database_port}/{self.database_name}"
        )

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",")]

    @property
    def mail_configured(self) -> bool:
        return bool(self.smtp_host)

    @property
    def google_configured(self) -> bool:
        return bool(self.oauth_google_client_id and self.oauth_google_client_secret)

    @property
    def microsoft_configured(self) -> bool:
        return bool(
            self.oauth_microsoft_client_id and self.oauth_microsoft_client_secret
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
