"""Outbound email.

With no SMTP host configured the message is logged at WARNING instead of sent,
including the link. That keeps email verification on by default — the secure
choice — while leaving a local instance usable without a mail server. It is
loud rather than silent precisely because logging a password-reset link is not
something that should happen unnoticed in production.
"""
import logging
import smtplib
from email.message import EmailMessage

from app.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

# Kept here rather than imported from app.services.organizations, which imports
# this module — the constant is small enough not to warrant the cycle.
INVITATION_EXPIRY_DAYS = 7


def _deliver(message: EmailMessage) -> None:
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as smtp:
        if settings.smtp_use_tls:
            smtp.starttls()
        if settings.smtp_user:
            smtp.login(settings.smtp_user, settings.smtp_password)
        smtp.send_message(message)


def send_email(to: str, subject: str, body: str) -> bool:
    """Send a message. Returns whether it actually went out over SMTP.

    Never raises: a mail outage must not turn a successful registration into a
    500, and must not reveal to the caller whether an address exists.
    """
    if not settings.mail_configured:
        logger.warning(
            "SMTP not configured — email to %s not sent.\nSubject: %s\n%s",
            to,
            subject,
            body,
        )
        return False

    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)

    try:
        _deliver(message)
        return True
    except (smtplib.SMTPException, OSError) as exc:
        logger.error("Failed to send email to %s: %s", to, exc)
        return False


def send_verification_email(to: str, token: str) -> bool:
    link = f"{settings.frontend_base_url}/verify-email?token={token}"
    return send_email(
        to,
        "Confirm your Redworks address",
        "Welcome to Redworks.\n\n"
        f"Confirm this address to finish setting up your account:\n{link}\n\n"
        f"The link expires in {settings.email_verification_expiry_hours} hours. "
        "If you did not create an account you can ignore this message.\n",
    )


def send_invitation_email(
    to: str, token: str, organization_name: str, inviter: str
) -> bool:
    link = f"{settings.frontend_base_url}/accept-invite?token={token}"
    return send_email(
        to,
        f"{inviter} invited you to {organization_name} on Redworks",
        f"{inviter} has invited you to join {organization_name} on Redworks.\n\n"
        f"Accept the invitation here:\n{link}\n\n"
        "If you do not already have an account you will be asked to create one "
        f"with this address. The link expires in {INVITATION_EXPIRY_DAYS} days.\n",
    )


def send_password_reset_email(to: str, token: str) -> bool:
    link = f"{settings.frontend_base_url}/reset-password?token={token}"
    return send_email(
        to,
        "Reset your Redworks password",
        "Someone asked to reset the password for this address.\n\n"
        f"Choose a new one here:\n{link}\n\n"
        f"The link expires in {settings.password_reset_expiry_hours} hours and "
        "can be used once. If it was not you, no action is needed — your "
        "password has not changed.\n",
    )
