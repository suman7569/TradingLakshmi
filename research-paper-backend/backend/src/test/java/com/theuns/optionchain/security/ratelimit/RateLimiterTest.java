package com.theuns.optionchain.security.ratelimit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.theuns.optionchain.config.AuthProperties;
import java.time.Duration;
import org.junit.jupiter.api.Test;

class RateLimiterTest {

  final AuthProperties.Limit threePerHour = new AuthProperties.Limit(3, Duration.ofHours(1));

  @Test
  void allowsTheCapacityThenRefusesWithARetryAfter() {
    RateLimiter limiter = new RateLimiter();
    for (int i = 0; i < 3; i++) {
      limiter.consume("ip:1.2.3.4", threePerHour);
    }
    assertThatThrownBy(() -> limiter.consume("ip:1.2.3.4", threePerHour))
        .isInstanceOf(RateLimitExceededException.class)
        .satisfies(
            e -> {
              Duration retry = ((RateLimitExceededException) e).retryAfter();
              assertThat(retry).isPositive().isLessThanOrEqualTo(Duration.ofHours(1));
            });
  }

  @Test
  void keysAreIndependentAndResetForgetsEverything() {
    RateLimiter limiter = new RateLimiter();
    for (int i = 0; i < 3; i++) {
      limiter.consume("a", threePerHour);
    }
    limiter.consume("b", threePerHour); // other key unaffected
    limiter.reset();
    limiter.consume("a", threePerHour);
  }
}
