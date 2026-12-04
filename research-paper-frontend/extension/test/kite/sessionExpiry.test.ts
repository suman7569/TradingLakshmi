// Step 4.3: daily expiry time from config (EF-A: 6 AM next day; zone Asia/Kolkata = UTC+05:30).
import { describe, expect, it } from 'vitest';
import { KITE_CONFIG, KiteConfigSchema } from '../../src/config/kiteConfig';
import { isValidTimeZone, nextDailyExpiry } from '../../src/core/kite/sessionExpiry';

const IST = 'Asia/Kolkata';
const utc = (iso: string): number => Date.parse(iso);

describe('nextDailyExpiry', () => {
  it('login during the day -> 06:00 IST the next day', () => {
    // 10:00 IST on 29 Nov = 04:30 UTC; next 06:00 IST = 30 Nov 00:30 UTC
    expect(nextDailyExpiry(utc('2026-11-29T04:30:00Z'), '06:00', IST)).toBe(
      utc('2026-11-30T00:30:00Z'),
    );
  });
  it('login late evening -> next morning', () => {
    // 23:59 IST 29 Nov = 18:29 UTC
    expect(nextDailyExpiry(utc('2026-11-29T18:29:00Z'), '06:00', IST)).toBe(
      utc('2026-11-30T00:30:00Z'),
    );
  });
  it('login before 06:00 IST -> the same morning', () => {
    // 05:30 IST 30 Nov = 00:00 UTC
    expect(nextDailyExpiry(utc('2026-11-30T00:00:00Z'), '06:00', IST)).toBe(
      utc('2026-11-30T00:30:00Z'),
    );
  });
  it('login exactly at 06:00 IST -> the next day (strictly after)', () => {
    expect(nextDailyExpiry(utc('2026-11-30T00:30:00Z'), '06:00', IST)).toBe(
      utc('2026-12-01T00:30:00Z'),
    );
  });
  it('crosses month and year ends', () => {
    expect(nextDailyExpiry(utc('2026-12-31T12:00:00Z'), '06:00', IST)).toBe(
      utc('2027-01-01T00:30:00Z'),
    );
  });
  it('works for a zone with daylight saving (generic arithmetic)', () => {
    // Europe/London: 06:00 BST on 29 Mar 2026 (DST starts 01:00 UTC) = 05:00 UTC
    expect(nextDailyExpiry(utc('2026-03-28T12:00:00Z'), '06:00', 'Europe/London')).toBe(
      utc('2026-03-29T05:00:00Z'),
    );
  });
  it('rejects a malformed time', () => {
    expect(() => nextDailyExpiry(0, '6am', IST)).toThrow();
  });
});

describe('session expiry config (A5)', () => {
  it('comes from the versioned config with source and date', () => {
    expect(KITE_CONFIG.session).toMatchObject({ expiresAtLocal: '06:00', timeZone: IST });
    expect(KITE_CONFIG.session.source).toContain('kite.trade');
  });
  it('an unknown time zone or bad time fails at load', () => {
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    const bad = (session: object) =>
      KiteConfigSchema.safeParse({
        ...KITE_CONFIG,
        session: { ...KITE_CONFIG.session, ...session },
      }).success;
    expect(bad({ timeZone: 'Mars/Olympus' })).toBe(false);
    expect(bad({ expiresAtLocal: '25:00' })).toBe(false);
    expect(bad({})).toBe(true);
  });
});
