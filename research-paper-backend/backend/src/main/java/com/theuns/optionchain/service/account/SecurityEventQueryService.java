package com.theuns.optionchain.service.account;

import com.theuns.optionchain.common.web.ClientIpResolver;
import com.theuns.optionchain.config.AuthProperties;
import com.theuns.optionchain.domain.SecurityEvent;
import com.theuns.optionchain.domain.User;
import com.theuns.optionchain.repo.SecurityEventRepository;
import com.theuns.optionchain.repo.UserRepository;
import com.theuns.optionchain.security.ratelimit.RateLimiter;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemFactory;
import com.theuns.optionchain.web.problem.ProblemType;
import com.theuns.optionchain.web.problem.ValidationFailedException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Limit;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * GET /account/security-events (ACC-14, AUTH_DESIGN 7): the caller's own events, newest first,
 * keyset pagination (no OFFSET) with an opaque cursor. IPs are masked.
 */
@Service
public class SecurityEventQueryService {

  public static final int DEFAULT_LIMIT = 20;
  public static final int MAX_LIMIT = 100;

  private final UserRepository users;
  private final SecurityEventRepository events;
  private final RateLimiter rateLimiter;
  private final AuthProperties auth;

  public SecurityEventQueryService(
      UserRepository users,
      SecurityEventRepository events,
      RateLimiter rateLimiter,
      AuthProperties auth) {
    this.users = users;
    this.events = events;
    this.rateLimiter = rateLimiter;
    this.auth = auth;
  }

  public record EventView(String type, Instant occurredAt, String ipMasked) {}

  public record Page(List<EventView> items, String nextCursor) {}

  @Transactional(readOnly = true)
  public Page page(UUID userPublicId, String cursor, Integer limit) {
    rateLimiter.consume("sessions:" + userPublicId, auth.rateLimits().sessionsPerUser());
    int size = limit == null ? DEFAULT_LIMIT : limit;
    if (size < 1 || size > MAX_LIMIT) {
      throw new ValidationFailedException(
          List.of(new ProblemFactory.FieldError("limit", "OUT_OF_RANGE")));
    }
    User user =
        users
            .findByPublicId(userPublicId)
            .orElseThrow(() -> new ApiException(ProblemType.UNAUTHORIZED, "Sign in again."));
    // One extra row tells whether there is a next page.
    List<SecurityEvent> rows;
    if (cursor == null || cursor.isEmpty()) {
      rows = events.findFirstPage(user.getId(), Limit.of(size + 1));
    } else {
      Cursor c = Cursor.decode(cursor);
      rows = events.findPageAfter(user.getId(), c.createdAt(), c.id(), Limit.of(size + 1));
    }
    boolean more = rows.size() > size;
    List<SecurityEvent> pageRows = more ? rows.subList(0, size) : rows;
    List<EventView> items = new ArrayList<>(pageRows.size());
    for (SecurityEvent e : pageRows) {
      items.add(
          new EventView(e.getType().name(), e.getCreatedAt(), ClientIpResolver.mask(e.getIp())));
    }
    String next = null;
    if (more) {
      SecurityEvent last = pageRows.get(pageRows.size() - 1);
      next = new Cursor(last.getCreatedAt(), last.getId()).encode();
    }
    return new Page(items, next);
  }

  /**
   * Position in the caller's own stream (time + row id as tie-breaker). The query is always scoped
   * to the caller's user id, so a forged cursor can only move within the caller's own events.
   */
  record Cursor(Instant createdAt, long id) {
    String encode() {
      String raw = createdAt.getEpochSecond() + "." + createdAt.getNano() + "." + id;
      return Base64.getUrlEncoder()
          .withoutPadding()
          .encodeToString(raw.getBytes(StandardCharsets.US_ASCII));
    }

    static Cursor decode(String value) {
      try {
        if (value.length() > 64) {
          throw new IllegalArgumentException("too long");
        }
        String raw = new String(Base64.getUrlDecoder().decode(value), StandardCharsets.US_ASCII);
        String[] p = raw.split("\\.");
        if (p.length != 3) {
          throw new IllegalArgumentException("shape");
        }
        return new Cursor(
            Instant.ofEpochSecond(Long.parseLong(p[0]), Long.parseLong(p[1])),
            Long.parseLong(p[2]));
      } catch (RuntimeException e) {
        throw new ValidationFailedException(
            List.of(new ProblemFactory.FieldError("cursor", "INVALID")));
      }
    }
  }
}
