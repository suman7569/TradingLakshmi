package com.theuns.optionchain.web.advice;

import com.theuns.optionchain.security.ratelimit.RateLimitExceededException;
import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemFactory;
import com.theuns.optionchain.web.problem.ProblemType;
import com.theuns.optionchain.web.problem.ValidationFailedException;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.lang.Nullable;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/**
 * Every error leaves as {@code application/problem+json} (RFC 9457) with a catalogue slug. Spring's
 * own exceptions (bad JSON, unknown fields, wrong media type, 404, 405, ...) are mapped by status;
 * services throw {@link ApiException}; anything else is a 500 with no internals.
 */
@RestControllerAdvice
public class GlobalExceptionHandler extends ResponseEntityExceptionHandler {

  private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

  private final ProblemFactory problems;

  public GlobalExceptionHandler(ProblemFactory problems) {
    this.problems = problems;
  }

  @ExceptionHandler(ApiException.class)
  ResponseEntity<ProblemDetail> handleApi(ApiException ex, HttpServletRequest request) {
    ProblemDetail body =
        problems.withProperties(
            problems.create(ex.type(), ex.getMessage(), request.getRequestURI()), ex.properties());
    return ResponseEntity.status(ex.type().status()).body(body);
  }

  @ExceptionHandler(ValidationFailedException.class)
  ResponseEntity<ProblemDetail> handleValidation(
      ValidationFailedException ex, HttpServletRequest request) {
    return ResponseEntity.badRequest()
        .body(
            problems.validation(
                "Request validation failed.", request.getRequestURI(), ex.errors()));
  }

  @ExceptionHandler(RateLimitExceededException.class)
  ResponseEntity<ProblemDetail> handleRateLimit(
      RateLimitExceededException ex, HttpServletRequest request) {
    ProblemDetail body =
        problems.create(
            ProblemType.RATE_LIMITED,
            "Too many requests. Try again later.",
            request.getRequestURI());
    return ResponseEntity.status(ProblemType.RATE_LIMITED.status())
        .header("Retry-After", String.valueOf(ex.retryAfter().toSeconds()))
        .body(body);
  }

  @ExceptionHandler(Exception.class)
  ResponseEntity<ProblemDetail> handleUnexpected(Exception ex, HttpServletRequest request) {
    log.error("Unhandled exception on {} {}", request.getMethod(), request.getRequestURI(), ex);
    ProblemDetail body =
        problems.create(
            ProblemType.INTERNAL_ERROR,
            "Unexpected error. Quote the correlation id when reporting it.",
            request.getRequestURI());
    return ResponseEntity.status(ProblemType.INTERNAL_ERROR.status()).body(body);
  }

  @Override
  protected ResponseEntity<Object> handleMethodArgumentNotValid(
      MethodArgumentNotValidException ex,
      HttpHeaders headers,
      HttpStatusCode status,
      WebRequest request) {
    List<ProblemFactory.FieldError> errors =
        ex.getBindingResult().getFieldErrors().stream()
            .map(e -> new ProblemFactory.FieldError(e.getField(), e.getCode()))
            .toList();
    ProblemDetail body = problems.validation("Request validation failed.", path(request), errors);
    // super: skip this class's generic mapping below, the body is already final.
    return super.handleExceptionInternal(ex, body, headers, status, request);
  }

  /** Maps every other Spring MVC exception to the catalogue by HTTP status. */
  @Override
  protected ResponseEntity<Object> handleExceptionInternal(
      Exception ex,
      @Nullable Object body,
      HttpHeaders headers,
      HttpStatusCode status,
      WebRequest request) {
    ProblemType type = ProblemType.forStatus(status.value());
    if (type == ProblemType.INTERNAL_ERROR) {
      log.error("Framework error {} on {}", status.value(), path(request), ex);
    }
    ProblemDetail problem = problems.create(type, safeDetail(type), path(request));
    problem.setStatus(status.value());
    return super.handleExceptionInternal(ex, problem, headers, status, request);
  }

  private static String safeDetail(ProblemType type) {
    return switch (type) {
      case VALIDATION_FAILED -> "The request body or parameters are invalid.";
      case NOT_FOUND -> "No such resource.";
      case METHOD_NOT_ALLOWED -> "This method is not allowed for the resource.";
      case UNSUPPORTED_MEDIA_TYPE -> "Content-Type must be application/json.";
      case NOT_ACCEPTABLE -> "Only application/json responses are available.";
      case PAYLOAD_TOO_LARGE -> "The request body is too large.";
      default -> "Unexpected error. Quote the correlation id when reporting it.";
    };
  }

  private static String path(WebRequest request) {
    return request instanceof ServletWebRequest swr ? swr.getRequest().getRequestURI() : null;
  }
}
