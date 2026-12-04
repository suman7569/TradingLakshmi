package com.theuns.optionchain.web.advice;

import com.theuns.optionchain.web.problem.ProblemFactory;
import com.theuns.optionchain.web.problem.ProblemType;
import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.web.servlet.error.ErrorController;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Replaces Boot's /error JSON so errors raised outside Spring MVC (servlet filters, the container)
 * are problem+json too. Never exposes the exception message.
 */
@RestController
public class ProblemErrorController implements ErrorController {

  private final ProblemFactory problems;

  public ProblemErrorController(ProblemFactory problems) {
    this.problems = problems;
  }

  @RequestMapping("/error")
  ResponseEntity<ProblemDetail> error(HttpServletRequest request) {
    Object code = request.getAttribute(RequestDispatcher.ERROR_STATUS_CODE);
    int status = code instanceof Integer i ? i : 500;
    Object uri = request.getAttribute(RequestDispatcher.ERROR_REQUEST_URI);
    ProblemType type = ProblemType.forStatus(status);
    ProblemDetail body =
        problems.create(type, type.title() + ".", uri instanceof String s ? s : null);
    body.setStatus(status);
    return ResponseEntity.status(status).body(body);
  }
}
