// Side-panel "Instrument list" card (Step 5.1, MKT-01): today's Kite instruments dump - state,
// per-exchange progress, skipped rows, "connect Kite first", retry.
import { AppError, type ExchangeProgress, type InstrumentsStatus } from '@ocl/shared';
import { useCallback, useEffect, useState } from 'react';
import { Notice } from '../account/forms';
import { useMarket } from './marketApi';

const mb = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`;
const time = (ms: number): string =>
  new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

function headline(s: InstrumentsStatus): string {
  switch (s.state) {
    case 'IDLE':
      return 'No instrument list yet.';
    case 'NEEDS_KITE':
      return "Connect Kite first - today's instrument list downloads from Kite with your own key.";
    case 'RUNNING':
      return `Downloading the instrument list for ${s.targetDate ?? 'today'}...`;
    case 'DONE':
      return `Instrument list of ${s.activeDate ?? '-'} is ready.`;
    case 'FAILED':
      return s.activeDate === null
        ? 'The instrument list could not be downloaded.'
        : `The new instrument list could not be downloaded; the list of ${s.activeDate} stays in use.`;
  }
}

function ExchangeRow({ e }: { e: ExchangeProgress }): React.JSX.Element {
  const pct =
    e.totalBytes !== null && e.totalBytes > 0
      ? Math.min(100, Math.round((e.bytes / e.totalBytes) * 100))
      : null;
  return (
    <li data-testid="instruments-exchange" data-exchange={e.exchange} data-state={e.state}>
      <strong>{e.exchange}</strong>{' '}
      {e.state === 'RUNNING' ? (
        <>
          <progress max={100} value={pct ?? undefined} aria-label={`${e.exchange} download`} />{' '}
          {e.rows.toLocaleString()} rows, {mb(e.bytes)}
        </>
      ) : e.state === 'DONE' ? (
        <>
          {e.rows.toLocaleString()} rows
          {e.badRows > 0 ? <span className="muted"> ({e.badRows} skipped)</span> : null}
        </>
      ) : (
        <span className="muted">{e.state === 'FAILED' ? 'failed' : 'waiting'}</span>
      )}
    </li>
  );
}

export function InstrumentsSection(): React.JSX.Element | null {
  const { request, subscribeInstruments } = useMarket();
  const [status, setStatus] = useState<InstrumentsStatus | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await request('market.instruments.status', {}));
    } catch (raw: unknown) {
      setNotice(AppError.from(raw).userMessage);
    }
  }, [request]);
  useEffect(() => {
    void load();
    return subscribeInstruments?.(() => {
      void load();
    });
  }, [load, subscribeInstruments]);

  const start = (force: boolean): void => {
    setNotice(null);
    request('market.instruments.load', { force }).then(setStatus, (raw: unknown) => {
      setNotice(AppError.from(raw).userMessage);
    });
  };

  if (status === null) return null;
  return (
    <section aria-labelledby="instruments-title" className="card">
      <h2 id="instruments-title">Instrument list</h2>
      <p aria-live="polite" data-testid="instruments-state" data-state={status.state}>
        {headline(status)}
      </p>
      {status.exchanges.length > 0 ? (
        <ul className="plain" aria-label="Exchanges">
          {status.exchanges.map((e) => (
            <ExchangeRow key={e.exchange} e={e} />
          ))}
        </ul>
      ) : null}
      {status.state === 'FAILED' && status.error !== null ? (
        <Notice kind="error">
          {new AppError(status.error).userMessage}
          {status.nextAttemptAt === null
            ? null
            : ` Next automatic try at ${time(status.nextAttemptAt)}.`}
        </Notice>
      ) : null}
      {status.state === 'FAILED' ? (
        <button
          type="button"
          onClick={() => {
            start(false);
          }}
        >
          Try again now
        </button>
      ) : null}
      {status.state === 'DONE' || status.state === 'IDLE' ? (
        <button
          type="button"
          onClick={() => {
            start(status.state === 'DONE');
          }}
        >
          {status.state === 'DONE' ? 'Download again' : 'Download now'}
        </button>
      ) : null}
      {notice === null ? null : <Notice kind="error">{notice}</Notice>}
    </section>
  );
}
