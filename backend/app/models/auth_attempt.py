from datetime import datetime

from sqlalchemy import Boolean, DateTime, Index, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import UUIDMixin

LOGIN = "login"
REGISTER = "register"
PASSWORD_RESET = "password_reset"


class AuthAttempt(Base, UUIDMixin):
    """One recorded attempt at an authentication action.

    Rate limiting reads this table rather than in-process counters so limits
    survive a restart and hold across more than one worker.

    ``identifier`` is the email for login and reset, and the client IP for
    registration — registration is limited per source, not per address, because
    the address is what the attacker varies.
    """

    __tablename__ = "auth_attempts"
    # The only query is "recent attempts of this kind for this identifier",
    # which a composite index serves and three single-column ones do not.
    __table_args__ = (
        Index("ix_auth_attempts_lookup", "kind", "identifier", "created_at"),
    )

    kind: Mapped[str] = mapped_column(String(50), nullable=False)
    identifier: Mapped[str] = mapped_column(String(320), nullable=False)
    ip_address: Mapped[str | None] = mapped_column(String(45), nullable=True)
    succeeded: Mapped[bool] = mapped_column(Boolean, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
