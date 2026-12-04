package com.theuns.optionchain.service.auth;

import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.EmailTokenPurpose;
import com.theuns.optionchain.domain.EmailVerificationToken;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.EmailVerificationTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemType;
import java.time.Clock;
import java.time.Instant;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** verify-email and resend-verification (AUTH_DESIGN 3, ACC-02). */
@Service
public class EmailVerificationService {

  static final String INVALID = "Link invalid or expired - request a new one.";

  private final EmailVerificationTokenRepository emailTokens;
  private final UserRepository users;
  private final SecurityEventRepository events;
  private final OneTimeTokens tokens;
  private final RegistrationService registration;
  private final RateLimiter rateLimiter;
  private final AuthProperties auth;
  private final Clock clock;

  public EmailVerificationService(
      EmailVerificationTokenRepository emailTokens,
      UserRepository users,
      SecurityEventRepository events,
      OneTimeTokens tokens,
      RegistrationService registration,
      RateLimiter rateLimiter,
      AuthProperties auth,
      Clock clock) {
    this.emailTokens = emailTokens;
    this.users = users;
    this.events = events;
    this.tokens = tokens;
    this.registration = registration;
    this.rateLimiter = rateLimiter;
    this.auth = auth;
    this.clock = clock;
  }

  /**
   * Single use: unknown, expired, superseded and already-used tokens all give the same 400
   * token-invalid (owner's Step 3.2: a reused token fails; AUTH_DESIGN's idempotent retry [TA] not
   * implemented).
   */
  @Transactional
  public void verify(String token, String clientIp, String userAgent) {
    rateLimiter.consume(
        "verify-ip:" + ClientIpResolver.rateLimitKey(clientIp), auth.rateLimits().verifyPerIp());
    if (!tokens.looksValid(token)) {
      throw new ApiException(ProblemType.TOKEN_INVALID, INVALID);
    }
    Instant now = clock.instant();
    EmailVerificationToken stored =
        emailTokens
            .findByTokenHash(tokens.hash(token))
            .filter(t -> t.getPurpose() == EmailTokenPurpose.VERIFY_EMAIL)
            .filter(t -> t.getUsedAt() == null)
            .filter(t -> t.getExpiresAt().isAfter(now))
            .orElseThrow(() -> new ApiException(ProblemType.TOKEN_INVALID, INVALID));
    stored.markUsed(now);
    User user = stored.getUser();
    if (user.getEmailVerifiedAt() == null) {
      user.verifyEmail(now);
      events.save(
          SecurityEvent.of(
              user,
              SecurityEventType.EMAIL_VERIFIED,
              now,
              ClientIpResolver.toBytes(clientIp),
              RegistrationService.truncate(userAgent),
              null));
    }
  }

  /** Always succeeds silently (no enumeration); sends a new link only to an unverified account. */
  @Transactional
  public void resend(String email, String clientIp) {
    rateLimiter.consume(
        "resend-ip:" + ClientIpResolver.rateLimitKey(clientIp), auth.rateLimits().resendPerIp());
    String emailNormalized = EmailNormalizer.normalize(email);
    rateLimiter.consume("email:" + emailNormalized, auth.rateLimits().perEmail());
    users
        .findByEmailNormalized(emailNormalized)
        .filter(u -> u.getEmailVerifiedAt() == null)
        .ifPresent(u -> registration.issueVerification(u, clock.instant()));
  }
}
