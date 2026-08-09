"""Outbound email: the SMTP path and the no-SMTP fallback."""
import logging
import smtplib
from unittest.mock import MagicMock, patch

import pytest

from app.services import mail


@pytest.fixture
def configured(monkeypatch):
    """Pretend SMTP is set up, without touching a network."""
    monkeypatch.setattr(mail.settings, "smtp_host", "smtp.example.test")
    monkeypatch.setattr(mail.settings, "smtp_user", "postbox")
    monkeypatch.setattr(mail.settings, "smtp_password", "hunter2")


def test_without_smtp_the_message_is_logged_not_sent(caplog):
    """Verification stays on by default; a local instance is still usable."""
    with caplog.at_level(logging.WARNING):
        sent = mail.send_email("kev@example.com", "Subject", "Body text")

    assert sent is False
    assert "not sent" in caplog.text
    assert "Body text" in caplog.text, "the link must be recoverable from the log"


def test_the_fallback_warns_rather_than_whispers(caplog):
    """Logging a reset link should be conspicuous in production."""
    with caplog.at_level(logging.WARNING):
        mail.send_password_reset_email("kev@example.com", "tok")

    assert any(r.levelno >= logging.WARNING for r in caplog.records)


def test_sends_over_smtp_when_configured(configured):
    with patch.object(mail, "_deliver") as deliver:
        sent = mail.send_email("kev@example.com", "Subject", "Body")

    assert sent is True
    message = deliver.call_args[0][0]
    assert message["To"] == "kev@example.com"
    assert message["Subject"] == "Subject"
    assert message["From"] == mail.settings.smtp_from


def test_a_delivery_failure_is_reported_not_raised(configured, caplog):
    """A mail outage must not turn a successful registration into a 500."""
    with patch.object(mail, "_deliver", side_effect=smtplib.SMTPException("nope")):
        with caplog.at_level(logging.ERROR):
            sent = mail.send_email("kev@example.com", "Subject", "Body")

    assert sent is False
    assert "Failed to send email" in caplog.text


def test_a_network_error_is_also_swallowed(configured):
    with patch.object(mail, "_deliver", side_effect=OSError("connection refused")):
        assert mail.send_email("kev@example.com", "Subject", "Body") is False


def test_verification_email_carries_a_usable_link(configured):
    with patch.object(mail, "_deliver") as deliver:
        mail.send_verification_email("kev@example.com", "tok-123")

    body = deliver.call_args[0][0].get_content()
    assert f"{mail.settings.frontend_base_url}/verify-email?token=tok-123" in body
    assert str(mail.settings.email_verification_expiry_hours) in body


def test_reset_email_carries_a_usable_link(configured):
    with patch.object(mail, "_deliver") as deliver:
        mail.send_password_reset_email("kev@example.com", "tok-456")

    body = deliver.call_args[0][0].get_content()
    assert f"{mail.settings.frontend_base_url}/reset-password?token=tok-456" in body


def test_reset_email_reassures_a_recipient_who_did_not_ask(configured):
    """The message goes to people who did not request it, by design."""
    with patch.object(mail, "_deliver") as deliver:
        mail.send_password_reset_email("kev@example.com", "tok")

    body = deliver.call_args[0][0].get_content()
    assert "your password has not changed" in body.lower()


def test_deliver_uses_tls_and_credentials(configured, monkeypatch):
    smtp = MagicMock()
    monkeypatch.setattr(smtplib, "SMTP", MagicMock(return_value=smtp))
    smtp.__enter__ = MagicMock(return_value=smtp)
    smtp.__exit__ = MagicMock(return_value=False)

    mail.send_email("kev@example.com", "Subject", "Body")

    smtp.starttls.assert_called_once()
    smtp.login.assert_called_once_with("postbox", "hunter2")
    smtp.send_message.assert_called_once()


def test_deliver_skips_login_when_no_user_is_set(configured, monkeypatch):
    monkeypatch.setattr(mail.settings, "smtp_user", "")
    smtp = MagicMock()
    monkeypatch.setattr(smtplib, "SMTP", MagicMock(return_value=smtp))
    smtp.__enter__ = MagicMock(return_value=smtp)
    smtp.__exit__ = MagicMock(return_value=False)

    mail.send_email("kev@example.com", "Subject", "Body")

    smtp.login.assert_not_called()
