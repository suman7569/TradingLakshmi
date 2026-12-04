package com.theuns.optionchain.email;

/**
 * Mail requests published inside a transaction and sent only AFTER it commits, asynchronously
 * (AUTH_DESIGN 2: SMTP latency must not reveal which register path ran; a rolled-back request sends
 * nothing). The raw token travels only in memory to the mail - it is never stored or logged.
 */
public final class MailEvents {

  private MailEvents() {}

  /** "Confirm your email" with a fresh token. */
  public record VerificationMail(String to, String token) {
    @Override
    public String toString() {
      return "VerificationMail[to=" + to + ", token=<redacted>]";
    }
  }

  /** "Someone tried to register with your email" (address is already verified). */
  public record RegistrationAttemptNotice(String to) {}

  /** "Several failed sign-in attempts" - sent when an account enters its first lockout wait. */
  public record AccountLockedNotice(String to) {}

  /**
   * "We signed out a device because of unusual activity" - refresh-token reuse (AUTH_DESIGN 5.3).
   */
  public record SessionRevokedNotice(String to) {}

  /** Step 3.4: "Reset your password" link (token in the URL fragment). */
  public record PasswordResetMail(String to, String token, long validMinutes) {
    @Override
    public String toString() {
      return "PasswordResetMail[to=" + to + ", token=<redacted>]";
    }
  }

  /** "Your password was changed" - after a reset or a change. */
  public record PasswordChangedNotice(String to) {}

  /** "Confirm your new email address" - sent to the NEW address only. */
  public record EmailChangeConfirmMail(String to, String token) {
    @Override
    public String toString() {
      return "EmailChangeConfirmMail[to=" + to + ", token=<redacted>]";
    }
  }

  /** To the OLD address when a change is requested (nothing has changed yet). */
  public record EmailChangeRequestedNotice(String to) {}

  /**
   * To an address that already has an account, when someone asks to move another account to it (no
   * token; the requester gets the same 202 as on success - no enumeration).
   */
  public record EmailChangeAddressInUseNotice(String to) {}

  /** To the OLD address after the change was confirmed. */
  public record EmailChangedNotice(String to) {}

  /** Step 3.5: deletion scheduled (GRACE_PERIOD) - date + how to cancel. */
  public record DeletionScheduledNotice(String to, java.time.Instant effectiveAt) {}

  /** Deletion cancelled within the grace period. */
  public record DeletionCancelledNotice(String to) {}

  /** Account deleted (address captured before the row was removed). */
  public record AccountDeletedNotice(String to) {}
}
