import { AppError, type UniverseResult } from '@ocl/shared';
import { useCallback, useEffect, useState } from 'react';
import { Notice } from '../account/forms';
import { useMarket } from './marketApi';

export function UniverseSection(): React.JSX.Element | null {
  const { request, subscribeInstruments } = useMarket();
  const [value, setValue] = useState<UniverseResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setValue(await request('market.underlyings', {}));
    } catch (raw: unknown) {
      setNotice(AppError.from(raw).userMessage);
    }
  }, [request]);

  useEffect(() => {
    void load();
    return subscribeInstruments?.(() => { void load(); });
  }, [load, subscribeInstruments]);

  if (value === null) return notice === null ? null : <Notice kind="error">{notice}</Notice>;
  const mismatchCount = value.mismatches.dumpIndexNotInConfig.length
    + value.mismatches.configIndexNotInDump.length
    + value.mismatches.niftyConstituentWithoutOptions.length;

  return (
    <section aria-labelledby="universe-title" className="card">
      <h2 id="universe-title">Option universe</h2>
      <p className="muted">
        Nifty 50 config: {value.lastUpdated} · <a href={value.sourceUrl} target="_blank" rel="noreferrer">source</a>
      </p>
      {mismatchCount > 0 ? (
        <Notice kind="error">
          Config/data mismatches: {value.mismatches.dumpIndexNotInConfig.map((x) => `dump-only ${x.exchange}:${x.symbol}`).join(', ')}
          {value.mismatches.configIndexNotInDump.map((x) => `config-only ${x.exchange}:${x.symbol}`).join(', ')}
          {value.mismatches.niftyConstituentWithoutOptions.length > 0
            ? ` Nifty constituents without options: ${value.mismatches.niftyConstituentWithoutOptions.join(', ')}`
            : ''}
        </Notice>
      ) : null}
      {value.underlyings.length === 0 ? <p className="muted">No in-scope option contracts loaded.</p> : (
        <ul className="plain" aria-label="Underlyings">
          {value.underlyings.map((u) => (
            <li key={`${u.exchange}:${u.symbol}`} data-testid="universe-underlying" data-symbol={u.symbol}>
              <strong>{u.exchange}:{u.symbol}</strong> · {u.kind} · lot {u.lotSize} · tick {u.tickSize}
              <br />
              <span className="muted">
                {u.expiries.map((e) => `${e.date} (${e.kind})`).join(', ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
