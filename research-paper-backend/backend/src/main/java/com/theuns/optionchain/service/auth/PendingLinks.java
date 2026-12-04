package com.theuns.optionchain.service.auth;

import com.theuns.optionchain.domain.EmailTokenPurpose;
import com.theuns.optionchain.repo.EmailVerificationTokenRepository;
import com.theuns.optionchain.repo.PasswordResetTokenRepository;
import java.time.Instant;
import org.springframework.stereotype.Component;

/**
 * Step 3.9 security review (High, SECURITY_REVIEW_AUTH F-B1): every recovery / "sign me out
 * everywhere" action must also kill links that are still waiting in some inbox. Otherwise an
 * attacker who once knew the password could request an email change to their own address, wait for
 * the victim to reset the password, and then confirm the still-valid link (account takeover).
 *
 * <p>Invalidates the user's open CHANGE_EMAIL links and password-reset links. Uses bulk updates
 * that clear the persistence context: call it before (re)loading entities you still change.
 */
@Component
public class PendingLinks {

  private final EmailVerificationTokenRepository emailTokens;
  private final PasswordResetTokenRepository resetTokens;

  public PendingLinks(
      EmailVerificationTokenRepository emailTokens, PasswordResetTokenRepository resetTokens) {
    this.emailTokens = emailTokens;
    this.resetTokens = resetTokens;
  }

  /** Called on password reset, password change, logout-all and deletion request. */
  public void invalidateAll(Long userId, Instant now) {
    emailTokens.supersedeUnused(userId, EmailTokenPurpose.CHANGE_EMAIL, now);
    resetTokens.supersedeUnused(userId, now);
  }
}
