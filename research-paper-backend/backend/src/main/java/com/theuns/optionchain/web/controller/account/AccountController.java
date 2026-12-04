package com.theuns.optionchain.web.controller.account;

import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.service.account.AccountService;
import com.theuns.optionchain.service.account.DeletionService;
import com.theuns.optionchain.service.account.ExportService;
import com.theuns.optionchain.service.account.SecurityEventQueryService;
import com.theuns.optionchain.service.auth.SessionService;
import com.theuns.optionchain.web.controller.account.AccountDtos.DeleteAccountRequest;
import com.theuns.optionchain.web.controller.account.AccountDtos.DeletionResponse;
import com.theuns.optionchain.web.controller.account.AccountDtos.SecurityEventDto;
import com.theuns.optionchain.web.controller.account.AccountDtos.SecurityEventPage;
import com.theuns.optionchain.web.controller.account.AccountDtos.SessionDto;
import com.theuns.optionchain.web.controller.auth.AuthDtos.ChangeEmailRequest;
import com.theuns.optionchain.web.controller.auth.AuthDtos.ChangePasswordRequest;
import com.theuns.optionchain.web.controller.auth.AuthDtos.ConfirmEmailChangeRequest;
import com.theuns.optionchain.web.controller.auth.AuthDtos.StatusResponse;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemType;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Account endpoints (AUTH_DESIGN 7, 10): password, email, sessions, events, delete, export. */
@RestController
@RequestMapping(path = "/api/v1/account", produces = MediaType.APPLICATION_JSON_VALUE)
public class AccountController {

  private final AccountService account;
  private final SessionService sessions;
  private final SecurityEventQueryService securityEvents;
  private final DeletionService deletions;
  private final ExportService exports;
  private final ClientIpResolver clientIp;

  public AccountController(
      AccountService account,
      SessionService sessions,
      SecurityEventQueryService securityEvents,
      DeletionService deletions,
      ExportService exports,
      ClientIpResolver clientIp) {
    this.account = account;
    this.sessions = sessions;
    this.securityEvents = securityEvents;
    this.deletions = deletions;
    this.exports = exports;
    this.clientIp = clientIp;
  }

  /** The caller's active sessions; {@code current} marks the one this access token belongs to. */
  @GetMapping("/sessions")
  @PreAuthorize("isAuthenticated()")
  public List<SessionDto> sessions(@AuthenticationPrincipal Jwt jwt) {
    return sessions.listSessions(userId(jwt), sessionId(jwt)).stream()
        .map(
            s ->
                new SessionDto(
                    s.id(),
                    s.deviceLabel(),
                    s.createdAt(),
                    s.lastUsedAt(),
                    s.expiresAt(),
                    s.current()))
        .toList();
  }

  /** Own sessions only: another user's id answers exactly like an unknown id (404, T-AUTH-07). */
  @DeleteMapping("/sessions/{id}")
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Void> revokeSession(
      @PathVariable("id") UUID id, @AuthenticationPrincipal Jwt jwt, HttpServletRequest request) {
    if (!sessions.revokeSession(userId(jwt), id, clientIp.resolve(request))) {
      throw new ApiException(ProblemType.NOT_FOUND, "Session not found.");
    }
    return ResponseEntity.noContent().build();
  }

  @GetMapping("/security-events")
  @PreAuthorize("isAuthenticated()")
  public SecurityEventPage securityEvents(
      @RequestParam(name = "cursor", required = false) String cursor,
      @RequestParam(name = "limit", required = false) Integer limit,
      @AuthenticationPrincipal Jwt jwt) {
    SecurityEventQueryService.Page page = securityEvents.page(userId(jwt), cursor, limit);
    return new SecurityEventPage(
        page.items().stream()
            .map(e -> new SecurityEventDto(e.type(), e.occurredAt(), e.ipMasked()))
            .toList(),
        page.nextCursor());
  }

  /** D4: GRACE_PERIOD -> 202 DELETION_SCHEDULED + effectiveAt (IMMEDIATE mode -> DELETED). */
  @PostMapping(path = "/delete", consumes = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<DeletionResponse> delete(
      @Valid @RequestBody DeleteAccountRequest body,
      @AuthenticationPrincipal Jwt jwt,
      HttpServletRequest request) {
    DeletionService.DeletionResult result =
        deletions.requestDeletion(caller(jwt, request), body.currentPassword());
    return ResponseEntity.status(HttpStatus.ACCEPTED)
        .body(new DeletionResponse(result.status(), result.effectiveAt()));
  }

  /** JSON download of everything stored for the caller; needs a recent password sign-in. */
  @GetMapping("/export")
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<ExportService.Export> export(
      @AuthenticationPrincipal Jwt jwt, HttpServletRequest request) {
    ExportService.Export export =
        exports.export(userId(jwt), authTime(jwt), clientIp.resolve(request));
    String file =
        "account-export-" + LocalDate.ofInstant(export.exportedAt(), ZoneOffset.UTC) + ".json";
    return ResponseEntity.ok()
        .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + file + "\"")
        .cacheControl(CacheControl.noStore())
        .contentType(MediaType.APPLICATION_JSON)
        .body(export);
  }

  private static UUID userId(Jwt jwt) {
    return UUID.fromString(jwt.getSubject());
  }

  private static UUID sessionId(Jwt jwt) {
    String sid = jwt.getClaimAsString("sid");
    return sid == null ? null : UUID.fromString(sid);
  }

  private static Instant authTime(Jwt jwt) {
    Object value = jwt.getClaims().get("auth_time");
    if (value instanceof Number n) {
      return Instant.ofEpochSecond(n.longValue());
    }
    if (value instanceof Instant i) {
      return i;
    }
    return null;
  }

  /** 204; other sessions revoked, this one kept - refresh to get an access token (new ver). */
  @PatchMapping(path = "/password", consumes = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Void> changePassword(
      @Valid @RequestBody ChangePasswordRequest body,
      @AuthenticationPrincipal Jwt jwt,
      HttpServletRequest request) {
    account.changePassword(caller(jwt, request), body.currentPassword(), body.newPassword());
    return ResponseEntity.noContent().build();
  }

  /** 202 CHECK_EMAIL whether or not the new address is free (no enumeration). */
  @PatchMapping(path = "/email", consumes = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<StatusResponse> changeEmail(
      @Valid @RequestBody ChangeEmailRequest body,
      @AuthenticationPrincipal Jwt jwt,
      HttpServletRequest request) {
    account.requestEmailChange(caller(jwt, request), body.newEmail(), body.currentPassword());
    return ResponseEntity.status(HttpStatus.ACCEPTED).body(StatusResponse.CHECK_EMAIL);
  }

  /** Public: posted by the /app/confirm-email landing page with the token from the new inbox. */
  @PostMapping(path = "/email/confirm", consumes = MediaType.APPLICATION_JSON_VALUE)
  public StatusResponse confirmEmail(
      @Valid @RequestBody ConfirmEmailChangeRequest body, HttpServletRequest request) {
    try {
      account.confirmEmailChange(
          body.token(), clientIp.resolve(request), request.getHeader(HttpHeaders.USER_AGENT));
    } catch (DataIntegrityViolationException concurrentWinner) {
      throw new ApiException(
          ProblemType.EMAIL_UNAVAILABLE, "This email address is no longer available.");
    }
    return StatusResponse.EMAIL_CHANGED;
  }

  private AccountService.Caller caller(Jwt jwt, HttpServletRequest request) {
    return new AccountService.Caller(
        userId(jwt),
        sessionId(jwt),
        clientIp.resolve(request),
        request.getHeader(HttpHeaders.USER_AGENT));
  }
}
