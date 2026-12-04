package com.theuns.optionchain.service.auth;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.theuns.optionchain.config.AuthProperties;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Component;

/**
 * Progressive lockout per normalised email (AUTH_DESIGN 4) - keyed on the email whether or not the
 * account exists, so lockout state reveals nothing. After {@code freeAttempts} failures within the
 * window, each further failure starts the next wait from {@code steps} (last step repeats). No
 * permanent lockout. In-process, lost on restart (ADR-018 / DATA_DESIGN 1.16).
 */
@Component
public class LockoutService {

  private record State(int failures, Instant windowStart, Instant lockedUntil) {}

  /** Outcome of recording a failure. */
  public record Failure(boolean lockStarted, Instant lockedUntil) {}

  private final Cache<String, State> states;
  private final AuthProperties.Lockout cfg;
  private final Clock clock;

  public LockoutService(AuthProperties properties, Clock clock) {
    this.cfg = properties.lockout();
    this.clock = clock;
    Duration longest = cfg.steps().stream().max(Duration::compareTo).orElseThrow();
    this.states =
        Caffeine.newBuilder()
            .maximumSize(200_000)
            .expireAfterWrite(cfg.window().compareTo(longest) > 0 ? cfg.window() : longest)
            .build();
  }

  /** Remaining wait, if the key is locked right now. */
  public Optional<Duration> currentWait(String emailKey) {
    State s = states.getIfPresent(emailKey);
    Instant now = clock.instant();
    if (s == null || s.lockedUntil() == null || !s.lockedUntil().isAfter(now)) {
      return Optional.empty();
    }
    return Optional.of(Duration.between(now, s.lockedUntil()));
  }

  /** Atomic per key (Step 3.9: parallel failures used to overwrite each other's count). */
  public Failure recordFailure(String emailKey) {
    Instant now = clock.instant();
    State updated =
        states
            .asMap()
            .compute(
                emailKey,
                (key, old) -> {
                  State previous =
                      old == null || old.windowStart().plus(cfg.window()).isBefore(now)
                          ? new State(0, now, null)
                          : old;
                  int failures = previous.failures() + 1;
                  Instant lockedUntil = null;
                  if (failures >= cfg.freeAttempts()) {
                    List<Duration> steps = cfg.steps();
                    lockedUntil =
                        now.plus(
                            steps.get(Math.min(failures - cfg.freeAttempts(), steps.size() - 1)));
                  }
                  return new State(failures, previous.windowStart(), lockedUntil);
                });
    boolean started = updated.lockedUntil() != null && updated.failures() == cfg.freeAttempts();
    return new Failure(started, updated.lockedUntil());
  }

  public void reset(String emailKey) {
    states.invalidate(emailKey);
  }
}
