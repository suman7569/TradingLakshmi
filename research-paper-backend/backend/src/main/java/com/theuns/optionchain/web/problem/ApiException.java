package com.theuns.optionchain.web.problem;

import java.util.Map;

/**
 * Thrown by services to answer with a catalogue problem. {@code detail} must be safe for the client
 * (no internals, no secrets); {@code properties} become extra problem members (e.g. {@code
 * serverVersion} for version-conflict).
 */
public class ApiException extends RuntimeException {

  private final ProblemType type;
  private final transient Map<String, Object> properties;

  public ApiException(ProblemType type, String detail) {
    this(type, detail, Map.of());
  }

  public ApiException(ProblemType type, String detail, Map<String, Object> properties) {
    super(detail);
    this.type = type;
    this.properties = Map.copyOf(properties);
  }

  public ProblemType type() {
    return type;
  }

  public Map<String, Object> properties() {
    return properties;
  }
}
