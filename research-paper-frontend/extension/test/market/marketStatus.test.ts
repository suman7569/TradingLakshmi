import { describe, expect, it } from 'vitest';
import { epochAtLocal } from '../../src/core/kite/sessionExpiry';
import {
  MARKET_CALENDAR,
  marketSessionStatus,
  type MarketCalendar,
} from '../../src/core/market/marketStatus';

const TZ = MARKET_CALENDAR.timeZone;
const at = (date: string, time: string): number => epochAtLocal(date, time, TZ);

describe('market session calendar', () => {
  it.each([
    ['08:59', 'closed'],
    ['09:00', 'preOpen'],
    ['09:14', 'preOpen'],
    ['09:15', 'open'],
    ['15:39', 'open'],
    ['15:40', 'closed'],
  ] as const)('NFO at %s is %s', (time, state) => {
    expect(marketSessionStatus('NFO', at('2026-12-03', time)).state).toBe(state);
  });

  it('uses the equity close boundary for NSE', () => {
    expect(marketSessionStatus('NSE', at('2026-12-03', '15:29')).state).toBe('open');
    expect(marketSessionStatus('NSE', at('2026-12-03', '15:30')).state).toBe('closed');
  });

  it('marks configured exchange holidays and weekends as holidays', () => {
    const holiday = marketSessionStatus('NFO', at('2026-01-26', '12:00'));
    expect(holiday.state).toBe('holiday');
    expect(holiday.detail).toBe('Trading holiday');
    expect(holiday.nextChangeAt).toBe(at('2026-01-27', '09:00'));

    const weekend = marketSessionStatus('NSE', at('2026-12-05', '12:00'));
    expect(weekend.state).toBe('holiday');
    expect(weekend.detail).toBe('Weekend');
  });

  it('does not alter regular market hours on the configured Nifty expiry day', () => {
    expect(marketSessionStatus('NFO', at('2026-12-01', '10:00')).state).toBe('open');
  });

  it('returns unknown when the exchange or year lacks a verified calendar', () => {
    expect(marketSessionStatus('BSE', at('2026-12-03', '10:00')).state).toBe('unknown');
    expect(marketSessionStatus('NSE', at('2027-01-04', '10:00')).state).toBe('unknown');
  });

  it('honours configured special-session hours, including on a weekend', () => {
    const exchange = MARKET_CALENDAR.exchanges.NSE;
    const calendar: MarketCalendar = {
      ...MARKET_CALENDAR,
      exchanges: {
        ...MARKET_CALENDAR.exchanges,
        NSE: {
          ...exchange,
          specialSessions: [
            { date: '2026-12-06', name: 'Special trading', open: '18:00', close: '19:00' },
          ],
        },
      },
    };
    expect(marketSessionStatus('NSE', at('2026-12-06', '17:59'), calendar).state).toBe('closed');
    expect(marketSessionStatus('NSE', at('2026-12-06', '18:00'), calendar)).toMatchObject({
      state: 'special',
      detail: 'Special trading',
      nextChangeAt: at('2026-12-06', '19:00'),
    });
    expect(marketSessionStatus('NSE', at('2026-12-06', '19:00'), calendar).state).toBe('closed');
  });
});
