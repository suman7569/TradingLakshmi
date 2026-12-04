import { z } from 'zod';
import { epochAtLocal, localDate } from '../kite/sessionExpiry';
import calendarJson from '../../config/market-calendar.v1.json';

const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  });
const LocalTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Source = z.strictObject({
  label: z.string().min(1),
  url: z.url(),
  checkedOn: IsoDate,
});
const Hours = z.strictObject({
  preOpen: LocalTime,
  open: LocalTime,
  close: LocalTime,
});
const Holiday = z.strictObject({ date: IsoDate, label: z.string().min(1) });
const SpecialSession = z.strictObject({
  date: IsoDate,
  name: z.string().min(1),
  open: LocalTime,
  close: LocalTime,
});
const ExchangeCalendar = z
  .strictObject({
    sources: z.array(Source).min(1),
    coveredYears: z.array(z.int().min(2000).max(2100)),
    hours: Hours.nullable(),
    holidays: z.array(Holiday),
    specialSessions: z.array(SpecialSession),
  })
  .superRefine((value, context) => {
    if (value.coveredYears.length > 0 && value.hours === null)
      context.addIssue({
        code: 'custom',
        message: 'Covered calendar years require session hours.',
      });
    if (
      value.hours !== null &&
      !(value.hours.preOpen < value.hours.open && value.hours.open < value.hours.close)
    )
      context.addIssue({
        code: 'custom',
        message: 'Session hours must be in chronological order.',
      });
    for (const entry of [...value.holidays, ...value.specialSessions]) {
      if (!value.coveredYears.includes(Number(entry.date.slice(0, 4))))
        context.addIssue({
          code: 'custom',
          message: `Calendar entry ${entry.date} is outside covered years.`,
        });
    }
    for (const entry of value.specialSessions) {
      if (entry.open >= entry.close)
        context.addIssue({
          code: 'custom',
          message: `Special session ${entry.date} must open before it closes.`,
        });
    }
  });

export const MarketCalendarV1Schema = z.strictObject({
  version: z.literal(1),
  timeZone: z.string().min(1),
  exchanges: z.strictObject({
    NSE: ExchangeCalendar,
    BSE: ExchangeCalendar,
    NFO: ExchangeCalendar,
    BFO: ExchangeCalendar,
  }),
});

export const MARKET_CALENDAR = MarketCalendarV1Schema.parse(calendarJson);
export type MarketCalendar = z.infer<typeof MarketCalendarV1Schema>;
export type MarketExchange = keyof MarketCalendar['exchanges'];
export type MarketSessionState = 'preOpen' | 'open' | 'closed' | 'holiday' | 'special' | 'unknown';

export interface MarketSessionStatus {
  exchange: MarketExchange;
  date: string;
  state: MarketSessionState;
  detail: string | null;
  nextChangeAt: number | null;
}

export function marketSessionStatus(
  exchange: MarketExchange,
  at: number,
  calendar: MarketCalendar = MARKET_CALENDAR,
): MarketSessionStatus {
  const date = localDate(at, calendar.timeZone);
  const config = calendar.exchanges[exchange];
  const year = Number(date.slice(0, 4));
  if (!config.coveredYears.includes(year) || config.hours === null)
    return { exchange, date, state: 'unknown', detail: null, nextChangeAt: null };

  const special = config.specialSessions.find((entry) => entry.date === date);
  if (special !== undefined) {
    const opensAt = epochAtLocal(date, special.open, calendar.timeZone);
    const closesAt = epochAtLocal(date, special.close, calendar.timeZone);
    if (at >= opensAt && at < closesAt)
      return { exchange, date, state: 'special', detail: special.name, nextChangeAt: closesAt };
    if (at < opensAt)
      return { exchange, date, state: 'closed', detail: null, nextChangeAt: opensAt };
    return {
      exchange,
      date,
      state: 'closed',
      detail: null,
      nextChangeAt: nextTradingStart(exchange, date, calendar),
    };
  }

  const holiday = config.holidays.find((entry) => entry.date === date);
  if (isWeekend(date) || holiday !== undefined)
    return {
      exchange,
      date,
      state: 'holiday',
      detail: holiday?.label ?? 'Weekend',
      nextChangeAt: nextTradingStart(exchange, date, calendar),
    };

  const preOpenAt = epochAtLocal(date, config.hours.preOpen, calendar.timeZone);
  const openAt = epochAtLocal(date, config.hours.open, calendar.timeZone);
  const closeAt = epochAtLocal(date, config.hours.close, calendar.timeZone);
  if (at < preOpenAt)
    return { exchange, date, state: 'closed', detail: null, nextChangeAt: preOpenAt };
  if (at < openAt) return { exchange, date, state: 'preOpen', detail: null, nextChangeAt: openAt };
  if (at < closeAt) return { exchange, date, state: 'open', detail: null, nextChangeAt: closeAt };
  return {
    exchange,
    date,
    state: 'closed',
    detail: null,
    nextChangeAt: nextTradingStart(exchange, date, calendar),
  };
}

function nextTradingStart(
  exchange: MarketExchange,
  date: string,
  calendar: MarketCalendar,
): number | null {
  const config = calendar.exchanges[exchange];
  if (config.hours === null) return null;
  for (let offset = 1; offset <= 370; offset++) {
    const candidate = addDays(date, offset);
    if (!config.coveredYears.includes(Number(candidate.slice(0, 4)))) return null;
    const special = config.specialSessions.find((entry) => entry.date === candidate);
    if (special !== undefined) return epochAtLocal(candidate, special.open, calendar.timeZone);
    if (isWeekend(candidate) || config.holidays.some((entry) => entry.date === candidate)) continue;
    return epochAtLocal(candidate, config.hours.preOpen, calendar.timeZone);
  }
  return null;
}

function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return day === 0 || day === 6;
}

function addDays(date: string, days: number): string {
  const next = new Date(`${date}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}
