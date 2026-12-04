package com.theuns.optionchain.service.auth;

import com.theuns.optionchain.common.id.UuidV7;
import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.config.AppProperties;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.Consent;
import com.theuns.optionchain.domain.ConsentDocument;
import com.theuns.optionchain.domain.EmailTokenPurpose;
import com.theuns.optionchain.domain.EmailVerificationToken;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.email.MailEvents;
import com.theuns.optionchain.repo.ConsentRepository;
import com.theuns.optionchain.repo.EmailVerificationTokenRepository;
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
import java.util.Optional;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Register (AUTH_DESIGN 2, ACC-01, ACC-17) without account enumeration: new email, existing
 * unverified and existing verified all return the same result, all run exactly one Argon2 hash, and
 * all mail is sent asynchronously after commit.
 */
@Service
public class RegistrationService {

  private final UserRepository users;
  private final ConsentRepository consents;
  private final EmailVerificationTokenRepository emailTokens;
  private final SecurityEventRepository events;
  private final PasswordEncoder passwordEncoder;
  private final PasswordPolicy passwordPolicy;
  private final OneTimeTokens tokens;
  private final RateLimiter rateLimiter;
  private final ApplicationEventPublisher publisher;
  private final AppProperties app;
  private final AuthProperties auth;
  private final Clock clock;

  public RegistrationService(
      UserRepository users,
      ConsentRepository consents,
      EmailVerificationTokenRepository emailTokens,
      SecurityEventRepository events,
      PasswordEncoder passwordEncoder,
      PasswordPolicy passwordPolicy,
      OneTimeTokens tokens,
      RateLimiter rateLimiter,
      ApplicationEventPublisher publisher,
      AppProperties app,
      AuthProperties auth,
      Clock clock) {
    this.users = users;
    this.consents = consents;
    this.emailTokens = emailTokens;
    this.events = events;
    this.passwordEncoder = passwordEncoder;
    this.passwordPolicy = passwordPolicy;
    this.tokens = tokens;
    this.rateLimiter = rateLimiter;
    this.publisher = publisher;
    this.app = app;
    this.auth = auth;
    this.clock = clock;
  }

  /** Always returns normally (202 CHECK_EMAIL) unless the request itself is invalid or limited. */
  @Transactional
  public void register(RegisterCommand cmd) {
    rateLimiter.consume(
        "register-ip:" + ClientIpResolver.rateLimitKey(cmd.clientIp()),
        auth.rateLimits().registerPerIp());
    String emailNormalized = EmailNormalizer.normalize(cmd.email());

    if (!app.legal().termsVersion().equals(cmd.acceptedTermsVersion())
        || !app.legal().privacyVersion().equals(cmd.acceptedPrivacyVersion())) {
      throw new ApiException(
          ProblemType.CONSENT_VERSION_OUTDATED,
          "The terms or privacy notice changed. Please review and accept the current versions.",
          Map.of(
              "currentVersions",
              Map.of(
                  "terms", app.legal().termsVersion(), "privacy", app.legal().privacyVersion())));
    }
    List<String> violations = passwordPolicy.check(cmd.password(), emailNormalized);
    if (!violations.isEmpty()) {
      throw new ValidationFailedException(
          violations.stream()
              .map(code -> new ProblemFactory.FieldError("password", code))
              .toList());
    }
    // Same limit for every path, keyed by the normalised email (AUTH_DESIGN 12).
    rateLimiter.consume("email:" + emailNormalized, auth.rateLimits().perEmail());

    Instant now = clock.instant();
    // Exactly one Argon2 hash on every path: equal work = comparable timing (T-AUTH-01).
    String passwordHash = passwordEncoder.encode(cmd.password());
    Optional<User> existing = users.findByEmailNormalized(emailNormalized);
    if (existing.isEmpty()) {
      createAccount(cmd, emailNormalized, passwordHash, now);
    } else if (existing.get().getEmailVerifiedAt() == null) {
      issueVerification(existing.get(), now); // hash discarded
    } else {
      publisher.publishEvent(new MailEvents.RegistrationAttemptNotice(existing.get().getEmail()));
    }
  }

  private void createAccount(
      RegisterCommand cmd, String emailNormalized, String hash, Instant now) {
    User user =
        users.save(
            User.register(UuidV7.next(clock), cmd.email().trim(), emailNormalized, hash, now)
                .withDisplayName(cmd.displayName(), now));
    byte[] ip = ClientIpResolver.toBytes(cmd.clientIp());
    String ua = truncate(cmd.userAgent());
    consents.save(
        Consent.accept(user, ConsentDocument.TERMS, cmd.acceptedTermsVersion(), now, ip, ua));
    consents.save(
        Consent.accept(user, ConsentDocument.PRIVACY, cmd.acceptedPrivacyVersion(), now, ip, ua));
    events.save(SecurityEvent.of(user, SecurityEventType.REGISTERED, now, ip, ua, null));
    issueVerification(user, now);
  }

  /** Only the newest token works: older unused ones are superseded (AUTH_DESIGN 3). */
  public void issueVerification(User user, Instant now) {
    emailTokens.supersedeUnused(user.getId(), EmailTokenPurpose.VERIFY_EMAIL, now);
    String token = tokens.newToken();
    emailTokens.save(
        EmailVerificationToken.verifyEmail(
            user, tokens.hash(token), now, now.plus(auth.emailToken().verifyTtl())));
    publisher.publishEvent(new MailEvents.VerificationMail(user.getEmail(), token));
  }

  static String truncate(String userAgent) {
    if (userAgent == null) {
      return null;
    }
    return userAgent.length() <= 255 ? userAgent : userAgent.substring(0, 255);
  }
}
