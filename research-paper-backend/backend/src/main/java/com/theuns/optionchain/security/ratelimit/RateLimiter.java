package com.theuns.optionchain.security.ratelimit;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.theuns.optionchain.config.AuthProperties;
import io.github.bucket4j.Bandwidth;
import io.github.bucket4j.Bucket;
import io.github.bucket4j.ConsumptionProbe;
import java.time.Duration;
import org.springframework.stereotype.Component;

/**
 * In-process token buckets (ADR-018, Bucket4j). One bucket per key, e.g. {@code
 * register-ip:1.2.3.4} or {@code email:a@b.test}. Buckets live in a bounded Caffeine cache that
 * forgets idle keys, so a flood of distinct keys cannot exhaust memory. Limits are lost on restart
 * (accepted, ADR-018).
 */
@Component
public class RateLimiter {

  private static final int MAX_KEYS = 100_000;

  private final Cache<String, Bucket> buckets =
      Caffeine.newBuilder().maximumSize(MAX_KEYS).expireAfterAccess(Duration.ofHours(2)).build();

  /** Takes one token or throws {@link RateLimitExceededException}. */
  public void consume(String key, AuthProperties.Limit limit) {
    Bucket bucket =
        buckets.get(
            key + "|" + limit.capacity() + "/" + limit.period(),
            k ->
                Bucket.builder()
                    .addLimit(
                        Bandwidth.builder()
                            .capacity(limit.capacity())
                            .refillGreedy(limit.capacity(), limit.period())
                            .build())
                    .build());
    ConsumptionProbe probe = bucket.tryConsumeAndReturnRemaining(1);
    if (!probe.isConsumed()) {
      long seconds = Math.max(1, (probe.getNanosToWaitForRefill() + 999_999_999L) / 1_000_000_000L);
      throw new RateLimitExceededException(Duration.ofSeconds(seconds));
    }
  }

  /** Test support: forget all buckets. */
  public void reset() {
    buckets.invalidateAll();
  }
}
