package com.theuns.optionchain.common.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Gives every request an id (CLAUDE.md B5): taken from {@code X-Request-Id} when it is a safe
 * token, otherwise a new UUID. Put in the MDC (every log line of the request carries it), echoed in
 * the response header and used as {@code correlationId} in problem responses. Runs before the
 * Spring Security filter chain so 401/403 responses carry it too.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestIdFilter extends OncePerRequestFilter {

  public static final String HEADER = "X-Request-Id";
  public static final String MDC_KEY = "requestId";
  private static final String ATTRIBUTE = RequestIdFilter.class.getName() + ".id";

  /** Client-supplied ids are accepted only in this shape (no log injection, bounded size). */
  private static final Pattern SAFE_ID = Pattern.compile("^[A-Za-z0-9-]{8,64}$");

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    // Same id for the original request and its /error dispatch.
    String requestId =
        request.getAttribute(ATTRIBUTE) instanceof String existing
            ? existing
            : newOrIncoming(request);
    request.setAttribute(ATTRIBUTE, requestId);
    MDC.put(MDC_KEY, requestId);
    response.setHeader(HEADER, requestId);
    try {
      chain.doFilter(request, response);
    } finally {
      MDC.remove(MDC_KEY);
    }
  }

  @Override
  protected boolean shouldNotFilterErrorDispatch() {
    return false; // keep the id for the /error dispatch as well
  }

  private static String newOrIncoming(HttpServletRequest request) {
    String incoming = request.getHeader(HEADER);
    return incoming != null && SAFE_ID.matcher(incoming).matches()
        ? incoming
        : UUID.randomUUID().toString();
  }

  /** Current request id, or null outside a request. */
  public static String current() {
    return MDC.get(MDC_KEY);
  }
}
