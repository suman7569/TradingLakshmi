package com.theuns.optionchain.service.auth;

import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.domain.UserStatus;
import com.theuns.optionchain.email.MailEvents;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.service.auth.AuthResults.DeletionPending;
import com.theuns.optionchain.service.auth.AuthResults.EmailNotVerified;
import com.theuns.optionchain.service.auth.AuthResults.InvalidCredentials;
import com.theuns.optionchain.service.auth.AuthResults.Locked;
import com.theuns.optionchain.service.auth.AuthResults.LoginResult;
import com.theuns.optionchain.service.auth.AuthResults.LoginSuccess;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Login (AUTH_DESIGN 4) with constant work: unknown email and wrong password both run exactly one
 * Argon2 {@code matches} (against a real dummy hash made at startup) and get the same 401.
 */
@Service
public class LoginService {

  private final UserRepository users;
  private final SecurityEventRepository events;
  private final PasswordEncoder passwordEncoder;
  private final LockoutService lockout;
  private final SessionService sessions;
  private final RateLimiter rateLimiter;
  private final ApplicationEventPublisher publisher;
  private final AuthProperties auth;
  private final Clock clock;
  private final String dummyHash;

  public LoginService(
      UserRepository users,
      SecurityEventRepository events,
      PasswordEncoder passwordEncoder,
      LockoutService lockout,
      SessionService sessions,
      RateLimiter rateLimiter,
      ApplicationEventPublisher publisher,
      AuthProperties auth,
      Clock clock) {
    this.users = users;
    this.events = events;
    this.passwordEncoder = passwordEncoder;
    this.lockout = lockout;
    this.sessions = sessions;
    this.rateLimiter = rateLimiter;
    this.publisher = publisher;
    this.auth = auth;
    this.clock = clock;
    // Real hash with the current parameters, so the "no such user" path costs the same.
    this.dummyHash =
        passwordEncoder.encode("dummy-password-for-constant-time-" + System.nanoTime());
  }

  public record LoginCommand(
      String email, String password, String deviceLabel, String clientIp, String userAgent) {
    @Override
    public String toString() {
      return "LoginCommand[email=" + email + ", password=<redacted>]";
    }
  }

  /** Password check shared by login and cancel-deletion (same limits, lockout and events). */
  public sealed interface Credentials {}

  public record Authenticated(User user) implements Credentials {}

  public record Refused(LoginResult result) implements Credentials {}

  /**
   * IP limit, lockout, exactly one Argon2 check (dummy hash for unknown emails), LOGIN_FAILED /
   * lockout events. Joins the caller's transaction.
   */
  public Credentials authenticate(
      String email, String password, String clientIp, String userAgent) {
    rateLimiter.consume(
        "login-ip:" + ClientIpResolver.rateLimitKey(clientIp), auth.rateLimits().loginPerIp());
    String emailKey = EmailNormalizer.normalize(email);
    Optional<Duration> wait = lockout.currentWait(emailKey);
    if (wait.isPresent()) {
      return new Refused(new Locked(wait.get())); // same answer whether or not the account exists
    }
    Instant now = clock.instant();
    Optional<User> found = users.findByEmailNormalized(emailKey);
    String hash = found.map(User::getPasswordHash).orElse(null);
    boolean matches = passwordEncoder.matches(password, hash != null ? hash : dummyHash);
    byte[] ip = ClientIpResolver.toBytes(clientIp);
    String ua = RegistrationService.truncate(userAgent);
    if (hash == null || !matches) {
      LockoutService.Failure failure = lockout.recordFailure(emailKey);
      found.ifPresent(
          user -> {
            events.save(SecurityEvent.of(user, SecurityEventType.LOGIN_FAILED, now, ip, ua, null));
            if (failure.lockStarted()) {
              events.save(
                  SecurityEvent.of(
                      user, SecurityEventType.ACCOUNT_LOCKED_TEMPORARILY, now, ip, ua, null));
              publisher.publishEvent(new MailEvents.AccountLockedNotice(user.getEmail()));
            }
          });
      return new Refused(new InvalidCredentials());
    }
    lockout.reset(emailKey); // the password was right
    return new Authenticated(found.get());
  }

  @Transactional
  public LoginResult login(LoginCommand cmd) {
    Credentials credentials =
        authenticate(cmd.email(), cmd.password(), cmd.clientIp(), cmd.userAgent());
    if (credentials instanceof Refused refused) {
      return refused.result();
    }
    User user = ((Authenticated) credentials).user();
    Instant now = clock.instant();
    byte[] ip = ClientIpResolver.toBytes(cmd.clientIp());
    String ua = RegistrationService.truncate(cmd.userAgent());
    String hash = user.getPasswordHash();
    // Safe: only someone who knows the password learns these states.
    if (user.getStatus() == UserStatus.PENDING_VERIFICATION) {
      return new EmailNotVerified();
    }
    if (user.getStatus() == UserStatus.DELETION_PENDING) {
      return new DeletionPending();
    }
    if (passwordEncoder.upgradeEncoding(hash)) {
      user.upgradePasswordHash(passwordEncoder.encode(cmd.password()), now);
    }
    AuthResults.Tokens tokens =
        sessions.startSession(user, deviceLabel(cmd.deviceLabel()), ip, ua, now);
    events.save(
        SecurityEvent.of(
            user,
            SecurityEventType.LOGIN_SUCCESS,
            now,
            ip,
            ua,
            Map.of("amr", java.util.List.of("pwd"))));
    return new LoginSuccess(tokens);
  }

  static String deviceLabel(String label) {
    if (label == null || label.isBlank()) {
      return null;
    }
    String clean = label.strip();
    return clean.length() <= 80 ? clean : clean.substring(0, 80);
  }
}
