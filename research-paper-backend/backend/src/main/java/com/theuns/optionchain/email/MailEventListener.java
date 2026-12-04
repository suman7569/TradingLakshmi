package com.theuns.optionchain.email;

import com.theuns.optionchain.config.AppProperties;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * Sends queued mail after commit, on the mail executor. Failures are logged, never shown to users.
 */
@Component
public class MailEventListener {

  private static final Logger log = LoggerFactory.getLogger(MailEventListener.class);

  private final EmailService email;
  private final MailTemplates templates;
  private final String baseUrl;

  public MailEventListener(EmailService email, MailTemplates templates, AppProperties properties) {
    this.email = email;
    this.templates = templates;
    String base = properties.apiBaseUrl().toString();
    this.baseUrl = base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.VerificationMail event) {
    // Link base from config, never from the Host header (T-MAIL-05); token in the fragment
    // (never sent to servers or Referer, T-MAIL-01).
    String link = baseUrl + "/app/verify-email#token=" + event.token();
    send(
        templates.render(
            "verify-email", event.to(), "Confirm your email address", Map.of("link", link)),
        "verification");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.RegistrationAttemptNotice event) {
    send(
        templates.render(
            "registration-attempt",
            event.to(),
            "Someone tried to create an account with your email",
            Map.of("signInHint", "Open the extension and sign in, or reset your password.")),
        "registration-attempt");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.AccountLockedNotice event) {
    send(
        templates.render("account-locked", event.to(), "Several failed sign-in attempts", Map.of()),
        "account-locked");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.SessionRevokedNotice event) {
    send(
        templates.render(
            "session-revoked", event.to(), "We signed out a device for your safety", Map.of()),
        "session-revoked");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.PasswordResetMail event) {
    String link = baseUrl + "/app/reset-password#token=" + event.token();
    send(
        templates.render(
            "reset-password",
            event.to(),
            "Reset your password",
            Map.of("link", link, "minutes", Long.toString(event.validMinutes()))),
        "password-reset");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.PasswordChangedNotice event) {
    send(
        templates.render("password-changed", event.to(), "Your password was changed", Map.of()),
        "password-changed");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.EmailChangeConfirmMail event) {
    String link = baseUrl + "/app/confirm-email#token=" + event.token();
    send(
        templates.render(
            "confirm-email-change",
            event.to(),
            "Confirm your new email address",
            Map.of("link", link)),
        "email-change-confirm");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.EmailChangeRequestedNotice event) {
    send(
        templates.render(
            "email-change-requested",
            event.to(),
            "An email address change was requested",
            Map.of()),
        "email-change-requested");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.EmailChangeAddressInUseNotice event) {
    send(
        templates.render(
            "email-change-in-use", event.to(), "Someone tried to use your email address", Map.of()),
        "email-change-in-use");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.EmailChangedNotice event) {
    send(
        templates.render(
            "email-changed", event.to(), "Your account email address was changed", Map.of()),
        "email-changed");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.DeletionScheduledNotice event) {
    String date =
        java.time.format.DateTimeFormatter.ofPattern(
                "d MMMM yyyy, HH:mm 'UTC'", java.util.Locale.ENGLISH)
            .withZone(java.time.ZoneOffset.UTC)
            .format(event.effectiveAt());
    send(
        templates.render(
            "deletion-scheduled",
            event.to(),
            "Your account will be deleted",
            Map.of("effectiveAt", date)),
        "deletion-scheduled");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.DeletionCancelledNotice event) {
    send(
        templates.render(
            "deletion-cancelled", event.to(), "Your account deletion was cancelled", Map.of()),
        "deletion-cancelled");
  }

  @Async("mailExecutor")
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void on(MailEvents.AccountDeletedNotice event) {
    send(
        templates.render("account-deleted", event.to(), "Your account was deleted", Map.of()),
        "account-deleted");
  }

  private void send(EmailMessage message, String kind) {
    try {
      email.send(message);
      log.info("mail sent: {}", kind);
    } catch (RuntimeException e) {
      log.error("mail sending failed: {}", kind, e);
    }
  }
}
