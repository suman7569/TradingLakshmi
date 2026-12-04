package com.theuns.optionchain.web.problem;

import java.util.List;

/**
 * Business validation failure (e.g. password policy) answered as 400 validation-failed + errors[].
 */
public class ValidationFailedException extends RuntimeException {

  private final transient List<ProblemFactory.FieldError> errors;

  public ValidationFailedException(List<ProblemFactory.FieldError> errors) {
    super("validation failed");
    this.errors = List.copyOf(errors);
  }

  public List<ProblemFactory.FieldError> errors() {
    return errors;
  }
}
