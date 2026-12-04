package com.theuns.optionchain.security.ratelimit;

import java.time.Duration;

/** A Bucket4j bucket is empty; answered as 429 rate-limited + Retry-After (AUTH_DESIGN 12). */
public class RateLimitExceededException extends RuntimeException {

  private final transient Duration retryAfter;

  public RateLimitExceededException(Duration retryAfter) {
    super("rate limited");
    this.retryAfter = retryAfter;
  }

  public Duration retryAfter() {
    return retryAfter;
  }
}
