package com.theuns.optionchain.service.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.theuns.optionchain.support.TestAuthProperties;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

class LockoutServiceTest {

  /** Mutable clock for stepping through waits. */
  static final class StepClock extends Clock {
    Instant now = Instant.parse("2026-11-29T10:00:00Z");

    @Override
    public ZoneId getZone() {
      return ZoneOffset.UTC;
    }

    @Override
    public Clock withZone(ZoneId zone) {
      return this;
    }

    @Override
    public Instant instant() {
      return now;
    }
  }

  @Test
  void freeAttemptsThenProgressiveWaitsWithTheLastStepRepeating() {
    StepClock clock = new StepClock();
    LockoutService lockout =
        new LockoutService(TestAuthProperties.defaults(), clock); // 5 free; 1m,5m,15m,1h
    for (int i = 1; i <= 4; i++) {
      LockoutService.Failure f = lockout.recordFailure("a@x.test");
      assertThat(f.lockedUntil()).isNull();
    }
    assertThat(lockout.currentWait("a@x.test")).isEmpty();
    LockoutService.Failure fifth = lockout.recordFailure("a@x.test");
    assertThat(fifth.lockStarted()).isTrue();
    assertThat(lockout.currentWait("a@x.test")).contains(Duration.ofMinutes(1));
    Duration[] expected = {
      Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofHours(1), Duration.ofHours(1)
    };
    for (Duration wait : expected) {
      LockoutService.Failure f = lockout.recordFailure("a@x.test");
      assertThat(f.lockStarted()).isFalse(); // the notice is sent only once
      assertThat(Duration.between(clock.now, f.lockedUntil())).isEqualTo(wait);
    }
    clock.now = clock.now.plus(Duration.ofHours(1));
    assertThat(lockout.currentWait("a@x.test")).isEmpty(); // never permanent
  }

  @Test
  void successResetsAndKeysAreIndependentOfAccountExistence() {
    LockoutService lockout = new LockoutService(TestAuthProperties.defaults(), Clock.systemUTC());
    for (int i = 0; i < 5; i++) {
      lockout.recordFailure("nobody@x.test"); // works the same for an email without an account
    }
    assertThat(lockout.currentWait("nobody@x.test")).isPresent();
    assertThat(lockout.currentWait("other@x.test")).isEmpty();
    lockout.reset("nobody@x.test");
    assertThat(lockout.currentWait("nobody@x.test")).isEmpty();
  }

  @org.junit.jupiter.api.Test
  void parallelFailuresAreAllCounted() throws Exception {
    LockoutService lockout =
        new LockoutService(
            com.theuns.optionchain.support.TestAuthProperties.defaults(),
            java.time.Clock.fixed(
                java.time.Instant.parse("2026-11-29T10:00:00Z"), java.time.ZoneOffset.UTC));
    int threads = 16;
    java.util.concurrent.ExecutorService pool =
        java.util.concurrent.Executors.newFixedThreadPool(threads);
    java.util.concurrent.CountDownLatch start = new java.util.concurrent.CountDownLatch(1);
    java.util.List<java.util.concurrent.Future<LockoutService.Failure>> results =
        new java.util.ArrayList<>();
    for (int i = 0; i < threads; i++) {
      results.add(
          pool.submit(
              () -> {
                start.await();
                return lockout.recordFailure("race@example.test");
              }));
    }
    start.countDown();
    int lockStarts = 0;
    for (var f : results) {
      if (f.get().lockStarted()) {
        lockStarts++;
      }
    }
    pool.shutdown();
    // 16 failures counted: exactly one of them started the lock (the 5th), none were lost.
    org.assertj.core.api.Assertions.assertThat(lockStarts).isEqualTo(1);
    lockout.recordFailure("race@example.test"); // 17th: last step (1 h) repeats
    org.assertj.core.api.Assertions.assertThat(lockout.currentWait("race@example.test"))
        .hasValue(java.time.Duration.ofHours(1));
  }
}
