package com.theuns.optionchain.service.account;

import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.Consent;
import com.theuns.optionchain.domain.DeletionRequest;
import com.theuns.optionchain.domain.EmailVerificationToken;
import com.theuns.optionchain.domain.PasswordResetToken;
import com.theuns.optionchain.domain.RefreshToken;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.SecurityEventType;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.ConsentRepository;
import com.theuns.optionchain.repo.DeletionRequestRepository;
import com.theuns.optionchain.repo.EmailVerificationTokenRepository;
import com.theuns.optionchain.repo.PasswordResetTokenRepository;
import com.theuns.optionchain.repo.RefreshTokenRepository;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemType;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * GET /account/export (ACC-16, DPDP right to access; AUTH_DESIGN 10): every row the backend holds
 * for the caller, generated on request and never stored. Secrets are excluded by construction -
 * only the fields listed in the records below are copied (no password hash, no token hashes). Needs
 * a recent password sign-in (auth_time within app.auth.recent-auth-window).
 */
@Service
public class ExportService {

  public static final int SCHEMA_VERSION = 1;

  private final UserRepository users;
  private final ConsentRepository consents;
  private final RefreshTokenRepository refreshTokens;
  private final SecurityEventRepository events;
  private final EmailVerificationTokenRepository emailTokens;
  private final PasswordResetTokenRepository resetTokens;
  private final DeletionRequestRepository deletionRequests;
  private final RateLimiter rateLimiter;
  private final AuthProperties auth;
  private final Clock clock;

  public ExportService(
      UserRepository users,
      ConsentRepository consents,
      RefreshTokenRepository refreshTokens,
      SecurityEventRepository events,
      EmailVerificationTokenRepository emailTokens,
      PasswordResetTokenRepository resetTokens,
      DeletionRequestRepository deletionRequests,
      RateLimiter rateLimiter,
      AuthProperties auth,
      Clock clock) {
    this.users = users;
    this.consents = consents;
    this.refreshTokens = refreshTokens;
    this.events = events;
    this.emailTokens = emailTokens;
    this.resetTokens = resetTokens;
    this.deletionRequests = deletionRequests;
    this.rateLimiter = rateLimiter;
    this.auth = auth;
    this.clock = clock;
  }

  public record Export(
      int schemaVersion,
      Instant exportedAt,
      AccountData account,
      List<ConsentData> consents,
      List<SessionData> sessions,
      List<SecurityEventData> securityEvents,
      List<EmailTokenData> emailVerifications,
      List<PasswordResetData> passwordResetRequests,
      List<DeletionRequestData> deletionRequests,
      Map<String, Object> preferences) {}

  public record AccountData(
      UUID id,
      String email,
      String displayName,
      String status,
      Instant emailVerifiedAt,
      Instant createdAt,
      Instant updatedAt,
      boolean mfaEnabled,
      List<Object> linkedProviders) {}

  public record ConsentData(
      String document, String version, Instant acceptedAt, String ip, String userAgent) {}

  public record SessionData(
      UUID id,
      String deviceLabel,
      Instant createdAt,
      Instant lastUsedAt,
      Instant expiresAt,
      Instant revokedAt,
      String revokeReason,
      String ip,
      String userAgent) {}

  public record SecurityEventData(
      String type, Instant occurredAt, String ip, String userAgent, Map<String, Object> details) {}

  public record EmailTokenData(
      String purpose, String newEmail, Instant createdAt, Instant expiresAt, Instant usedAt) {}

  public record PasswordResetData(
      Instant requestedAt, Instant expiresAt, Instant usedAt, String ip) {}

  public record DeletionRequestData(
      UUID id,
      String mode,
      String status,
      Instant requestedAt,
      Instant effectiveAt,
      Instant cancelledAt) {}

  @Transactional
  public Export export(UUID userPublicId, Instant authTime, String clientIp) {
    Instant now = clock.instant();
    if (authTime == null || authTime.isBefore(now.minus(auth.recentAuthWindow()))) {
      throw new ApiException(
          ProblemType.RECENT_AUTH_REQUIRED, "Please confirm your password to download your data.");
    }
    rateLimiter.consume("export:" + userPublicId, auth.rateLimits().exportPerUser());
    User user =
        users
            .findByPublicId(userPublicId)
            .orElseThrow(() -> new ApiException(ProblemType.UNAUTHORIZED, "Sign in again."));
    Long id = user.getId();

    List<ConsentData> consentData = new ArrayList<>();
    for (Consent c : consents.findAllForUser(id)) {
      consentData.add(
          new ConsentData(
              c.getDocument().name(),
              c.getVersion(),
              c.getAcceptedAt(),
              ClientIpResolver.toText(c.getIp()),
              c.getUserAgent()));
    }

    List<SecurityEventData> eventData = new ArrayList<>();
    for (SecurityEvent e : events.findAllForUser(id)) {
      eventData.add(
          new SecurityEventData(
              e.getType().name(),
              e.getCreatedAt(),
              ClientIpResolver.toText(e.getIp()),
              e.getUserAgent(),
              e.getMetadata()));
    }

    List<EmailTokenData> emailData = new ArrayList<>();
    for (EmailVerificationToken t : emailTokens.findAllForUser(id)) {
      emailData.add(
          new EmailTokenData(
              t.getPurpose().name(),
              t.getNewEmail(),
              t.getCreatedAt(),
              t.getExpiresAt(),
              t.getUsedAt()));
    }

    List<PasswordResetData> resetData = new ArrayList<>();
    for (PasswordResetToken t : resetTokens.findAllForUser(id)) {
      resetData.add(
          new PasswordResetData(
              t.getCreatedAt(),
              t.getExpiresAt(),
              t.getUsedAt(),
              ClientIpResolver.toText(t.getRequestedIp())));
    }

    List<DeletionRequestData> deletionData = new ArrayList<>();
    for (DeletionRequest r : deletionRequests.findAllForUser(id)) {
      deletionData.add(
          new DeletionRequestData(
              r.getPublicId(),
              r.getMode().name(),
              r.getStatus().name(),
              r.getRequestedAt(),
              r.getEffectiveAt(),
              r.getCancelledAt()));
    }

    Export export =
        new Export(
            SCHEMA_VERSION,
            now,
            new AccountData(
                user.getPublicId(),
                user.getEmail(),
                user.getDisplayName(),
                user.getStatus().name(),
                user.getEmailVerifiedAt(),
                user.getCreatedAt(),
                user.getUpdatedAt(),
                user.isMfaEnabled(),
                List.of()),
            consentData,
            sessions(refreshTokens.findAllForUser(id)),
            eventData,
            emailData,
            resetData,
            deletionData,
            Map.of()); // preferences sync is a later step
    events.save(
        SecurityEvent.of(
            user,
            SecurityEventType.DATA_EXPORTED,
            now,
            ClientIpResolver.toBytes(clientIp),
            null,
            null));
    return export;
  }

  /** One entry per refresh-token family: first token = start, newest token = last use/state. */
  static List<SessionData> sessions(List<RefreshToken> tokensOldestFirst) {
    Map<UUID, List<RefreshToken>> byFamily = new LinkedHashMap<>();
    for (RefreshToken t : tokensOldestFirst) {
      byFamily.computeIfAbsent(t.getFamilyId(), k -> new ArrayList<>()).add(t);
    }
    List<SessionData> out = new ArrayList<>();
    byFamily.forEach(
        (family, chain) -> {
          RefreshToken first = chain.get(0);
          RefreshToken last = chain.get(chain.size() - 1);
          out.add(
              new SessionData(
                  family,
                  first.getDeviceLabel(),
                  first.getCreatedAt(),
                  last.getCreatedAt(),
                  last.getExpiresAt(),
                  last.getRevokedAt(),
                  last.getRevokeReason() == null ? null : last.getRevokeReason().name(),
                  ClientIpResolver.toText(first.getIp()),
                  first.getUserAgent()));
        });
    return out;
  }
}
