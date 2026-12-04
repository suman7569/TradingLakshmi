package com.theuns.optionchain.service.auth;

import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.PasswordResetToken;
import com.theuns.optionchain.domain.RevokeReason;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.email.MailEvents;
import com.theuns.optionchain.repo.PasswordResetTokenRepository;
import com.theuns.optionchain.repo.RefreshTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemFactory;
import com.theuns.optionchain.web.problem.ProblemType;
import com.theuns.optionchain.web.problem.ValidationFailedException;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Forgot / reset password (AUTH_DESIGN 14.2, 15.4; ACC-06, ACC-07). */
@Service
public class PasswordResetService {

  static final String INVALID = "Link invalid or expired - request a new one.";

  private final UserRepository users;
  private final PasswordResetTokenRepository resetTokens;
  private final RefreshTokenRepository refreshTokens;
  private final SecurityEventRepository events;
  private final PasswordEncoder passwordEncoder;
  private final PasswordPolicy passwordPolicy;
  private final OneTimeTokens tokens;
  private final LockoutService lockout;
  private final RateLimiter rateLimiter;
  private final ApplicationEventPublisher publisher;
  private final AuthProperties auth;
  private final Clock clock;
  private final PendingLinks pendingLinks;

  public PasswordResetService(
      UserRepository users,
      PasswordResetTokenRepository resetTokens,
      RefreshTokenRepository refreshTokens,
      SecurityEventRepository events,
      PasswordEncoder passwordEncoder,
      PasswordPolicy passwordPolicy,
      OneTimeTokens tokens,
      LockoutService lockout,
      RateLimiter rateLimiter,
      ApplicationEventPublisher publisher,
      AuthProperties auth,
      Clock clock,
      PendingLinks pendingLinks) {
    this.users = users;
    this.resetTokens = resetTokens;
    this.refreshTokens = refreshTokens;
    this.events = events;
    this.passwordEncoder = passwordEncoder;
    this.passwordPolicy = passwordPolicy;
    this.tokens = tokens;
    this.lockout = lockout;
    this.rateLimiter = rateLimiter;
    this.publisher = publisher;
    this.auth = auth;
    this.clock = clock;
    this.pendingLinks = pendingLinks;
  }

  /**
   * Always returns normally (202 CHECK_EMAIL) unless rate limited. A token is created and mailed
   * only if an account exists (verified or not); both paths generate a token so the CPU work is the
   * same, and the mail goes out asynchronously after commit (no SMTP timing signal).
   */
  @Transactional
  public void forgot(String email, String clientIp) {
    rateLimiter.consume(
        "forgot-ip:" + ClientIpResolver.rateLimitKey(clientIp), auth.rateLimits().forgotPerIp());
    String emailNormalized = EmailNormalizer.normalize(email);
    rateLimiter.consume("email:" + emailNormalized, auth.rateLimits().perEmail());
    String raw = tokens.newToken();
    String hash = tokens.hash(raw);
    users
        .findByEmailNormalized(emailNormalized)
        .ifPresent(
            user -> {
              Instant now = clock.instant();
              Long userId = user.getId();
              String to = user.getEmail();
              resetTokens.supersedeUnused(userId, now); // only the newest link works
              User ref = users.getReferenceById(userId);
              byte[] ip = ClientIpResolver.toBytes(clientIp);
              resetTokens.save(
                  PasswordResetToken.issue(
                      ref, hash, now, now.plus(auth.emailToken().resetTtl()), ip));
              events.save(
                  SecurityEvent.of(
                      ref, SecurityEventType.PASSWORD_RESET_REQUESTED, now, ip, null, null));
              publisher.publishEvent(
                  new MailEvents.PasswordResetMail(
                      to, raw, auth.emailToken().resetTtl().toMinutes()));
            });
  }

  /**
   * Single use (row lock against parallel replay): unknown, expired, superseded and used tokens
   * give one 400 token-invalid. On success: new hash, token_version++, ALL refresh families
   * revoked, lockout cleared, an unverified email becomes verified (inbox proven), event + notice
   * mail.
   */
  @Transactional
  public void reset(String token, String newPassword, String clientIp, String userAgent) {
    rateLimiter.consume(
        "reset-ip:" + ClientIpResolver.rateLimitKey(clientIp), auth.rateLimits().resetPerIp());
    if (!tokens.looksValid(token)) {
      throw new ApiException(ProblemType.TOKEN_INVALID, INVALID);
    }
    Instant now = clock.instant();
    PasswordResetToken stored =
        resetTokens
            .findByTokenHashForUpdate(tokens.hash(token))
            .filter(t -> t.getUsedAt() == null)
            .filter(t -> t.getExpiresAt().isAfter(now))
            .orElseThrow(() -> new ApiException(ProblemType.TOKEN_INVALID, INVALID));
    User user = stored.getUser();
    List<String> violations = passwordPolicy.check(newPassword, user.getEmailNormalized());
    if (!violations.isEmpty()) { // token stays usable (rolled back): the user can retry
      throw new ValidationFailedException(
          violations.stream()
              .map(code -> new ProblemFactory.FieldError("newPassword", code))
              .toList());
    }
    String hash = passwordEncoder.encode(newPassword);
    Long userId = user.getId();
    String emailNormalized = user.getEmailNormalized();
    String to = user.getEmail();
    // Bulk updates first (they clear the persistence context), then reload the user.
    int revoked = refreshTokens.revokeAllForUser(userId, RevokeReason.PASSWORD_RESET, now);
    // Marks this token used, any other open reset link, and open email-change links (F-B1).
    pendingLinks.invalidateAll(userId, now);
    User managed = users.findById(userId).orElseThrow();
    managed.changePassword(hash, now);
    if (managed.getEmailVerifiedAt() == null) {
      managed.verifyEmail(now);
    }
    lockout.reset(emailNormalized);
    events.save(
        SecurityEvent.of(
            managed,
            SecurityEventType.PASSWORD_RESET,
            now,
            ClientIpResolver.toBytes(clientIp),
            RegistrationService.truncate(userAgent),
            Map.of("sessionsRevoked", revoked)));
    publisher.publishEvent(new MailEvents.PasswordChangedNotice(to));
  }
}
