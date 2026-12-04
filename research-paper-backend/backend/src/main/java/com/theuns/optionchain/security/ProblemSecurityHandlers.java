package com.theuns.optionchain.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.theuns.optionchain.web.problem.ProblemFactory;
import com.theuns.optionchain.web.problem.ProblemType;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.stereotype.Component;

/** 401 / 403 from the security filter chain as problem+json (API_CONTRACTS 3). */
@Component
public class ProblemSecurityHandlers {

  private final ProblemFactory problems;
  private final ObjectMapper objectMapper;

  public ProblemSecurityHandlers(ProblemFactory problems, ObjectMapper objectMapper) {
    this.problems = problems;
    this.objectMapper = objectMapper;
  }

  public AuthenticationEntryPoint entryPoint() {
    return (request, response, ex) -> write(request, response, ProblemType.UNAUTHORIZED);
  }

  public AccessDeniedHandler accessDeniedHandler() {
    return (request, response, ex) -> write(request, response, ProblemType.FORBIDDEN);
  }

  private void write(HttpServletRequest request, HttpServletResponse response, ProblemType type)
      throws IOException {
    String detail =
        type == ProblemType.UNAUTHORIZED
            ? "Authentication is required for this resource."
            : "You are not allowed to access this resource.";
    ProblemDetail body = problems.create(type, detail, request.getRequestURI());
    response.setStatus(type.status().value());
    response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
    objectMapper.writeValue(response.getOutputStream(), body);
  }
}
