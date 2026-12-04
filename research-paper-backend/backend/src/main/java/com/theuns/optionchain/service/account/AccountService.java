package com.theuns.optionchain.service.account;

import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.EmailTokenPurpose;
import com.theuns.optionchain.domain.EmailVerificationToken;
import com.theuns.optionchain.domain.RevokeReason;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.email.MailEvents;
import com.theuns.optionchain.repo.EmailVerificationTokenRepository;
import com.theuns.optionchain.repo.RefreshTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.service.auth.EmailNormalizer;
import com.theuns.optionchain.service.auth.OneTimeTokens;
import com.theuns.optionchain.service.auth.PasswordPolicy;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemFactory;
import com.theuns.optionchain.web.problem.ProblemType;
import com.theuns.optionchain.web.problem.ValidationFailedException;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Signed-in account changes (AUTH_DESIGN 7, 14.3, 15.5): change password (ACC-08) and change email
 * (ACC-09). Both require the current password; MFA (totpCode) arrives with U-6.
 */
@Service
public class AccountService {

  static final String WRONG_PASSWORD = "Current password is incorrect.";
  static final String INVALID = "Link invalid or expired - request a new one.";
  public static final String EMAIL_UNCHANGED = "EMAIL_UNCHANGED";

  private final UserRepository users;
  private final RefreshTokenRepository refreshTokens;
  private final EmailVerificationTokenRepository emailTokens;
  private final SecurityEventRepository events;
  private final PasswordEncoder passwordEncoder;
  private final PasswordPolicy passwordPolicy;
  private final OneTimeTokens tokens;
  private final RateLimiter rateLimiter;
  private final ApplicationEventPublisher publisher;
  private final AuthProperties auth;
  private final Clock clock;
  private final com.theuns.optionchain.service.auth.PendingLinks pendingLinks;

  public AccountService(
      UserRepository users,
      RefreshTokenRepository refreshTokens,
      EmailVerificationTokenRepository emailTokens,
      SecurityEventRepository events,
      PasswordEncoder passwordEncoder,
      PasswordPolicy passwordPolicy,
      OneTimeTokens tokens,
      RateLimiter rateLimiter,
      ApplicationEventPublisher publisher,
      AuthProperties auth,
      Clock clock,
      com.theuns.optionchain.service.auth.PendingLinks pendingLinks) {
    this.users = users;
    this.refreshTokens = refreshTokens;
    this.emailTokens = emailTokens;
    this.events = events;
    this.passwordEncoder = passwordEncoder;
    this.passwordPolicy = passwordPolicy;
    this.tokens = tokens;
    this.rateLimiter = rateLimiter;
    this.publisher = publisher;
    this.auth = auth;
    this.clock = clock;
    this.pendingLinks = pendingLinks;
  }

  /** Who is asking and from which session (JWT {@code sub} + {@code sid}). */
  public record Caller(UUID userPublicId, UUID sessionId, String clientIp, String userAgent) {}

  /**
   * Current password required. Every other session is revoked, the caller's session (sid) is kept;
   * token_version++ so every access token - including the caller's - must be refreshed (AUTH_DESIGN
   * 7 note). Event + notice mail.
   */
  @Transactional
  public void changePassword(Caller caller, String currentPassword, String newPassword) {
    rateLimiter.consume(
        "change-password:" + caller.userPublicId(), auth.rateLimits().changePasswordPerUser());
    User user = load(caller);
    requirePassword(user, currentPassword);
    List<String> violations = passwordPolicy.check(newPassword, user.getEmailNormalized());
    if (!violations.isEmpty()) {
      throw new ValidationFailedException(
          violations.stream()
              .map(code -> new ProblemFactory.FieldError("newPassword", code))
              .toList());
    }
    String hash = passwordEncoder.encode(newPassword);
    Instant now = clock.instant();
    Long userId = user.getId();
    String to = user.getEmail();
    int revoked =
        caller.sessionId() == null
            ? refreshTokens.revokeAllForUser(userId, RevokeReason.PASSWORD_CHANGED, now)
            : refreshTokens.revokeAllForUserExcept(
                userId, caller.sessionId(), RevokeReason.PASSWORD_CHANGED, now);
    pendingLinks.invalidateAll(userId, now); // F-B1: no open email-change/reset link survives
    User managed = users.findById(userId).orElseThrow(); // reload after the bulk updates
    managed.changePassword(hash, now);
    events.save(
        SecurityEvent.of(
            managed,
            SecurityEventType.PASSWORD_CHANGED,
            now,
            ClientIpResolver.toBytes(caller.clientIp()),
            truncate(caller.userAgent()),
            Map.of("sessionsRevoked", revoked)));
    publisher.publishEvent(new MailEvents.PasswordChangedNotice(to));
  }

  /**
   * Always 202 for a correct password (no enumeration of the new address): a free address gets a
   * confirm link; an address that already has an account gets only a notice to its owner. The old
   * address is always told. Nothing changes until the link is confirmed.
   */
  @Transactional
  public void requestEmailChange(Caller caller, String newEmail, String currentPassword) {
    rateLimiter.consume(
        "change-email:" + caller.userPublicId(), auth.rateLimits().changeEmailPerUser());
    User user = load(caller);
    requirePassword(user, currentPassword);
    String trimmed = newEmail.trim();
    String normalized = EmailNormalizer.normalize(trimmed);
    if (normalized.equals(user.getEmailNormalized())) {
      throw new ValidationFailedException(
          List.of(new ProblemFactory.FieldError("newEmail", EMAIL_UNCHANGED)));
    }
    Instant now = clock.instant();
    String raw = tokens.newToken(); // generated on both paths: same work either way
    String hash = tokens.hash(raw);
    if (users.existsByEmailNormalized(normalized)) {
      publisher.publishEvent(new MailEvents.EmailChangeAddressInUseNotice(trimmed));
    } else {
      emailTokens.supersedeUnused(user.getId(), EmailTokenPurpose.CHANGE_EMAIL, now);
      user = users.findById(user.getId()).orElseThrow(); // reload after the bulk update
      emailTokens.save(
          EmailVerificationToken.changeEmail(
              user, hash, trimmed, now, now.plus(auth.emailToken().emailChangeTtl())));
      publisher.publishEvent(new MailEvents.EmailChangeConfirmMail(trimmed, raw));
    }
    publisher.publishEvent(new MailEvents.EmailChangeRequestedNotice(user.getEmail()));
    // The new address is not stored in the event (the old owner's log must not leak who else
    // uses the service; AUTH_DESIGN 13: no needless personal data).
    events.save(
        SecurityEvent.of(
            user,
            SecurityEventType.EMAIL_CHANGE_REQUESTED,
            now,
            ClientIpResolver.toBytes(caller.clientIp()),
            truncate(caller.userAgent()),
            null));
  }

  /**
   * Public (the link is opened from the new inbox). Single use under a row lock; uniqueness is
   * re-checked here and enforced by uq_users_email_normalized (a race loser gets 409). 409
   * email-unavailable reaches only someone holding a valid token for that address.
   */
  @Transactional
  public void confirmEmailChange(String token, String clientIp, String userAgent) {
    rateLimiter.consume(
        "confirm-email-ip:" + ClientIpResolver.rateLimitKey(clientIp),
        auth.rateLimits().confirmEmailPerIp());
    if (!tokens.looksValid(token)) {
      throw new ApiException(ProblemType.TOKEN_INVALID, INVALID);
    }
    Instant now = clock.instant();
    EmailVerificationToken stored =
        emailTokens
            .findByTokenHashForUpdate(tokens.hash(token))
            .filter(t -> t.getPurpose() == EmailTokenPurpose.CHANGE_EMAIL)
            .filter(t -> t.getUsedAt() == null)
            .filter(t -> t.getExpiresAt().isAfter(now))
            .orElseThrow(() -> new ApiException(ProblemType.TOKEN_INVALID, INVALID));
    String newEmail = stored.getNewEmail();
    String normalized = EmailNormalizer.normalize(newEmail);
    if (users.existsByEmailNormalized(normalized)) {
      throw new ApiException(
          ProblemType.EMAIL_UNAVAILABLE, "This email address is no longer available.");
    }
    User user = stored.getUser();
    String oldEmail = user.getEmail();
    stored.markUsed(now);
    user.changeEmail(newEmail, normalized, now);
    users.flush(); // a concurrent winner makes this fail here -> 409 (AccountController)
    events.save(
        SecurityEvent.of(
            user,
            SecurityEventType.EMAIL_CHANGED,
            now,
            ClientIpResolver.toBytes(clientIp),
            truncate(userAgent),
            null));
    publisher.publishEvent(new MailEvents.EmailChangedNotice(oldEmail));
  }

  private User load(Caller caller) {
    return users
        .findByPublicId(caller.userPublicId())
        .orElseThrow(() -> new ApiException(ProblemType.UNAUTHORIZED, "Sign in again."));
  }

  private void requirePassword(User user, String currentPassword) {
    if (currentPassword == null
        || user.getPasswordHash() == null
        || !passwordEncoder.matches(currentPassword, user.getPasswordHash())) {
      throw new ApiException(ProblemType.INVALID_CREDENTIALS, WRONG_PASSWORD);
    }
  }

  private static String truncate(String userAgent) {
    if (userAgent == null) {
      return null;
    }
    return userAgent.length() <= 255 ? userAgent : userAgent.substring(0, 255);
  }
}
