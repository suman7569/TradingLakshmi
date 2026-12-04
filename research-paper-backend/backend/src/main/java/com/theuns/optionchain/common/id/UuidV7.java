package com.theuns.optionchain.common.id;

import java.security.SecureRandom;
import java.time.Clock;
import java.util.UUID;

/**
 * UUIDv7 (RFC 9562): 48-bit Unix milliseconds + version 7 + 74 random bits. Time-ordered, so the
 * unique index on public_id / family_id inserts in order (ADR-016; in-house, no dependency).
 */
public final class UuidV7 {

  private static final SecureRandom RANDOM = new SecureRandom();

  private UuidV7() {}

  public static UUID next(Clock clock) {
    long millis = clock.millis() & 0xFFFF_FFFF_FFFFL;
    long randA = RANDOM.nextInt(1 << 12); // 12 bits
    long msb = (millis << 16) | (0x7L << 12) | randA;
    long lsb = (RANDOM.nextLong() & 0x3FFF_FFFF_FFFF_FFFFL) | 0x8000_0000_0000_0000L; // variant 10
    return new UUID(msb, lsb);
  }
}
