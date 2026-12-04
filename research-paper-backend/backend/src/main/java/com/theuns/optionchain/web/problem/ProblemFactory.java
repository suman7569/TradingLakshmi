package com.theuns.optionchain.web.problem;

import com.theuns.optionchain.common.web.RequestIdFilter;
import com.theuns.optionchain.config.AppProperties;
import java.net.URI;
import java.util.List;
import java.util.Map;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Component;

/**
 * Builds RFC 9457 problem details (API_CONTRACTS 1, 3): {@code type}, {@code title}, {@code
 * status}, {@code detail}, {@code instance}, {@code correlationId} (= request id) and optional
 * {@code errors[]}.
 */
@Component
public class ProblemFactory {

  private final String typeBase;

  public ProblemFactory(AppProperties properties) {
    String base = properties.apiBaseUrl().toString();
    this.typeBase = (base.endsWith("/") ? base : base + "/") + "problems/";
  }

  public ProblemDetail create(ProblemType type, String detail, String requestPath) {
    ProblemDetail problem = ProblemDetail.forStatus(type.status());
    problem.setType(URI.create(typeBase + type.slug()));
    problem.setTitle(type.title());
    problem.setDetail(detail);
    if (requestPath != null) {
      problem.setInstance(URI.create(requestPath));
    }
    String requestId = RequestIdFilter.current();
    if (requestId != null) {
      problem.setProperty("correlationId", requestId);
    }
    return problem;
  }

  /** One field error in {@code errors[]}: never echoes the rejected value. */
  public record FieldError(String field, String code) {}

  public ProblemDetail validation(String detail, String requestPath, List<FieldError> errors) {
    ProblemDetail problem = create(ProblemType.VALIDATION_FAILED, detail, requestPath);
    if (!errors.isEmpty()) {
      problem.setProperty("errors", errors);
    }
    return problem;
  }

  public ProblemDetail withProperties(ProblemDetail problem, Map<String, Object> properties) {
    properties.forEach(problem::setProperty);
    return problem;
  }
}
