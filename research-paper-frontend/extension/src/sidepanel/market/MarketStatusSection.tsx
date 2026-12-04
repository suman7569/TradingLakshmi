import { AppError, createLogger } from '@ocl/shared';
import { useEffect, useState } from 'react';
import {
  MARKET_CALENDAR,
  marketSessionStatus,
  type MarketExchange,
} from '../../core/market/marketStatus';
import { latestOiSnapshotAt } from '../../core/idb/appDb';
import { Notice } from '../account/forms';

const logger = createLogger({ scope: 'sidepanel:market' });
const EXCHANGES: readonly MarketExchange[] = ['NSE', 'BSE', 'NFO', 'BFO'];

function time(at: number): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: MARKET_CALENDAR.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
}

function timestamp(at: number): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: MARKET_CALENDAR.timeZone,
    dateStyle: 'medium',
    timeStyle: 'medium',
    hourCycle: 'h23',
  }).format(at);
}

function stateText(state: ReturnType<typeof marketSessionStatus>): string {
  switch (state.state) {
    case 'preOpen':
      return state.nextChangeAt === null
        ? 'Pre-open; next session time unavailable'
        : `Pre-open; regular session starts at ${time(state.nextChangeAt)} IST`;
    case 'open':
      return state.nextChangeAt === null
        ? 'Open; close time unavailable'
        : `Open until ${time(state.nextChangeAt)} IST`;
    case 'special':
      return state.nextChangeAt === null
        ? `${state.detail ?? 'Special session'}; close time unavailable`
        : `${state.detail ?? 'Special session'} until ${time(state.nextChangeAt)} IST`;
    case 'holiday':
      return `Holiday (${state.detail ?? 'Exchange holiday'})`;
    case 'closed':
      return state.nextChangeAt === null
        ? 'Closed; next session time unavailable'
        : `Closed; next session starts at ${time(state.nextChangeAt)} IST`;
    case 'unknown':
      return `Status unknown for ${state.date.slice(0, 4)}; calendar not verified`;
  }
}

export function MarketStatusSection({ now = Date.now }: { now?: () => number }): React.JSX.Element {
  const [at, setAt] = useState(now);
  const [snapshotAt, setSnapshotAt] = useState<number | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const sessions = EXCHANGES.map((exchange) => marketSessionStatus(exchange, at));
  const optionsSession = sessions.find((session) => session.exchange === 'NFO');
  const showSavedSnapshot =
    optionsSession !== undefined &&
    (optionsSession.state === 'closed' ||
      optionsSession.state === 'holiday' ||
      optionsSession.state === 'unknown');

  useEffect(() => {
    const timer = window.setInterval(() => {
      setAt(now());
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [now]);

  useEffect(() => {
    let active = true;
    void latestOiSnapshotAt(logger).then(
      (latest) => {
        if (active) setSnapshotAt(latest);
      },
      (raw: unknown) => {
        if (active) setSnapshotError(AppError.from(raw).userMessage);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <section aria-labelledby="market-status-title" className="card">
      <h2 id="market-status-title">Market status</h2>
      <ul className="plain" aria-label="Exchange market sessions">
        {sessions.map((session) => (
          <li
            key={session.exchange}
            data-testid={`market-session-${session.exchange}`}
            data-state={session.state}
          >
            <strong>{session.exchange}</strong> · {stateText(session)}
          </li>
        ))}
      </ul>
      {showSavedSnapshot ? (
        <div aria-live="polite" data-testid="market-snapshot-mode">
          <p>
            <strong data-testid="market-live-indicator">LIVE: OFF</strong>
          </p>
          {snapshotError !== null ? (
            <Notice kind="error">Could not read the saved market snapshot: {snapshotError}</Notice>
          ) : snapshotAt === null ? (
            <p className="muted">No saved option-chain snapshot is available.</p>
          ) : (
            <p data-testid="market-snapshot-time">
              Last saved option-chain snapshot: as of {timestamp(snapshotAt)} IST.
            </p>
          )}
        </div>
      ) : null}
      <details>
        <summary>About market calendar</summary>
        <p className="muted">
          Calendar v{MARKET_CALENDAR.version}; times use {MARKET_CALENDAR.timeZone}. Status uses the
          versioned exchange calendar; no live Kite market-status endpoint is assumed.
        </p>
        <ul className="plain" aria-label="Market calendar sources">
          {EXCHANGES.map((exchange) => (
            <li key={exchange}>
              <strong>{exchange}</strong>:{' '}
              {MARKET_CALENDAR.exchanges[exchange].sources.map((source, index) => (
                <span key={source.label}>
                  {index > 0 ? '; ' : null}
                  <a href={source.url} target="_blank" rel="noopener noreferrer">
                    {source.label}
                  </a>{' '}
                  (checked {source.checkedOn})
                </span>
              ))}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
