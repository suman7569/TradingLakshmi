package com.theuns.optionchain.service.account;

import com.theuns.optionchain.common.id.UuidV7;
import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.DeletionMode;
import com.theuns.optionchain.domain.DeletionRequest;
import com.theuns.optionchain.domain.DeletionStatus;
import com.theuns.optionchain.domain.RevokeReason;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.domain.UserStatus;
import com.theuns.optionchain.email.MailEvents;
import com.theuns.optionchain.repo.DeletionRequestRepository;
import com.theuns.optionchain.repo.RefreshTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimitExceededException;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.service.auth.AuthResults;
import com.theuns.optionchain.service.auth.LoginService;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemType;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.data.domain.Limit;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Account deletion (AUTH_DESIGN 10, ACC-15; D4/U-8: GRACE_PERIOD 7 days, afterwards only an
 * anonymous deletion_requests row remains). IMMEDIATE mode is supported by config.
 */
@Service
public class DeletionService {

  private static final Logger log = LoggerFactory.getLogger(DeletionService.class);

  private final UserRepository users;
  private final DeletionRequestRepository requests;
  private final RefreshTokenRepository refreshTokens;
  private final SecurityEventRepository events;
  private final PasswordEncoder passwordEncoder;
  private final LoginService login;
  private final RateLimiter rateLimiter;
  private final ApplicationEventPublisher publisher;
  private final AuthProperties auth;
  private final Clock clock;
  private final com.theuns.optionchain.service.auth.PendingLinks pendingLinks;

  public DeletionService(
      UserRepository users,
      DeletionRequestRepository requests,
      RefreshTokenRepository refreshTokens,
      SecurityEventRepository events,
      PasswordEncoder passwordEncoder,
      LoginService login,
      RateLimiter rateLimiter,
      ApplicationEventPublisher publisher,
      AuthProperties auth,
      Clock clock,
      com.theuns.optionchain.service.auth.PendingLinks pendingLinks) {
    this.users = users;
    this.requests = requests;
    this.refreshTokens = refreshTokens;
    this.events = events;
    this.passwordEncoder = passwordEncoder;
    this.login = login;
    this.rateLimiter = rateLimiter;
    this.publisher = publisher;
    this.auth = auth;
    this.clock = clock;
    this.pendingLinks = pendingLinks;
  }

  /** {@code DELETED} (IMMEDIATE) or {@code DELETION_SCHEDULED} with effectiveAt. */
  public record DeletionResult(String status, Instant effectiveAt) {}

  /**
   * Re-authentication with the current password (the access token alone is not enough). GRACE:
   * status DELETION_PENDING, every session revoked, token_version++, request PENDING until
   * effectiveAt, event + notice. IMMEDIATE: everything deleted now.
   */
  @Transactional
  public DeletionResult requestDeletion(AccountService.Caller caller, String currentPassword) {
    rateLimiter.consume("delete:" + caller.userPublicId(), auth.rateLimits().deletePerUser());
    User user =
        users
            .findByPublicId(caller.userPublicId())
            .orElseThrow(() -> new ApiException(ProblemType.UNAUTHORIZED, "Sign in again."));
    if (currentPassword == null
        || user.getPasswordHash() == null
        || !passwordEncoder.matches(currentPassword, user.getPasswordHash())) {
      throw new ApiException(ProblemType.INVALID_CREDENTIALS, "Current password is incorrect.");
    }
    Instant now = clock.instant();
    Long userId = user.getId();
    String email = user.getEmail();
    DeletionMode mode = auth.deletion().mode();
    Instant effectiveAt =
        mode == DeletionMode.IMMEDIATE ? now : now.plus(auth.deletion().gracePeriod());
    byte[] ip = ClientIpResolver.toBytes(caller.clientIp());

    refreshTokens.revokeAllForUser(userId, RevokeReason.ACCOUNT_DELETION, now); // clears context
    pendingLinks.invalidateAll(userId, now); // F-B1: no email change can be confirmed meanwhile
    User managed = users.findById(userId).orElseThrow();
    DeletionRequest request =
        requests.save(
            DeletionRequest.request(UuidV7.next(clock), managed, mode, now, effectiveAt, ip));
    if (mode == DeletionMode.IMMEDIATE) {
      purge(request, now);
      return new DeletionResult("DELETED", null);
    }
    managed.markDeletionPending(now);
    events.save(
        SecurityEvent.of(
            managed,
            SecurityEventType.ACCOUNT_DELETION_REQUESTED,
            now,
            ip,
            truncate(caller.userAgent()),
            Map.of("effectiveAt", effectiveAt.toString())));
    publisher.publishEvent(new MailEvents.DeletionScheduledNotice(email, effectiveAt));
    return new DeletionResult("DELETION_SCHEDULED", effectiveAt);
  }

  /**
   * POST /auth/cancel-deletion (public: the user cannot sign in while deletion is pending). Same IP
   * limit, lockout and uniform 401 as login; "not pending" is revealed only after the right
   * password.
   */
  @Transactional(noRollbackFor = {ApiException.class, RateLimitExceededException.class})
  public void cancelDeletion(String email, String password, String clientIp, String userAgent) {
    LoginService.Credentials credentials = login.authenticate(email, password, clientIp, userAgent);
    if (credentials instanceof LoginService.Refused refused) {
      if (refused.result() instanceof AuthResults.Locked locked) {
        throw new RateLimitExceededException(locked.retryAfter());
      }
      throw new ApiException(ProblemType.INVALID_CREDENTIALS, "Email or password is incorrect.");
    }
    User user = ((LoginService.Authenticated) credentials).user();
    if (user.getStatus() != UserStatus.DELETION_PENDING) {
      throw new ApiException(ProblemType.DELETION_NOT_PENDING, "No deletion is pending.");
    }
    Instant now = clock.instant();
    requests
        .findForUserForUpdate(user.getId(), DeletionStatus.PENDING)
        .ifPresent(r -> r.cancel(now));
    user.cancelDeletion(now);
    events.save(
        SecurityEvent.of(
            user,
            SecurityEventType.ACCOUNT_DELETION_CANCELLED,
            now,
            ClientIpResolver.toBytes(clientIp),
            truncate(userAgent),
            null));
    publisher.publishEvent(new MailEvents.DeletionCancelledNotice(user.getEmail()));
  }

  /**
   * Processes at most one due request in its own transaction ({@code FOR UPDATE SKIP LOCKED}).
   * Returns false when nothing is due. Called by {@link DeletionJob} in a loop.
   */
  @Transactional(propagation = Propagation.REQUIRES_NEW)
  public boolean processOneDue() {
    Instant now = clock.instant();
    List<DeletionRequest> due =
        requests.findDueForUpdateSkipLocked(DeletionStatus.PENDING, now, Limit.of(1));
    if (due.isEmpty()) {
      return false;
    }
    purge(due.get(0), now);
    return true;
  }

  /**
   * The IMMEDIATE steps: anonymise the request (user link + IP removed), delete the users row - the
   * database cascades to consents, tokens, sessions and security events (DATA_DESIGN 5.1) - and
   * mail the confirmation to the address captured first.
   */
  private void purge(DeletionRequest request, Instant now) {
    User user = request.getUser();
    Long userId = user.getId();
    String email = user.getEmail();
    request.complete(now);
    requests.flush();
    users.deleteByIdNow(userId);
    publisher.publishEvent(new MailEvents.AccountDeletedNotice(email));
    log.info("account deleted (request {})", request.getPublicId());
  }

  private static String truncate(String userAgent) {
    if (userAgent == null) {
      return null;
    }
    return userAgent.length() <= 255 ? userAgent : userAgent.substring(0, 255);
  }
}
