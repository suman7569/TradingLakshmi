import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { InstrumentQuote, OptionChainRow, OptionContract } from '../../core/market/optionChain';
import { quoteFreshness } from '../../core/market/optionChain';
import { Modal } from '../../shared/components';

export interface BasketAction {
  exchange: 'NFO' | 'BFO';
  tradingsymbol: string;
  transactionType: 'BUY' | 'SELL';
  quantity: number;
  orderType: 'LIMIT';
  price: number;
  product: 'NRML';
  variety: 'regular';
  validity: 'DAY';
  readonly: false;
}

const VIRTUALIZE_ABOVE = 60;

export function shouldVirtualizeRows(rowCount: number): boolean {
  return rowCount > VIRTUALIZE_ABOVE;
}

function timestamp(quoteAt: number | null): string {
  return quoteAt === null
    ? 'timestamp unavailable'
    : new Date(quoteAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

interface ValueCellProps {
  value: number | null;
  updatedAt: number | null;
  now: number;
  field: 'LTP' | 'OI' | 'Volume';
  contractLabel: string;
  side: 'CE' | 'PE';
  strike: number;
}

export const QuoteValueCell = memo(function QuoteValueCell({
  value,
  updatedAt,
  now,
  field,
  contractLabel,
  side,
  strike,
}: ValueCellProps): React.JSX.Element {
  const previous = useRef(value);
  const flashSetting = (() => {
    try {
      const raw = localStorage.getItem('ui.appSettings');
      if (raw === null) return true;
      const parsed = JSON.parse(raw) as { display?: { flashOnChange?: unknown } };
      return parsed.display?.flashOnChange !== false;
    } catch {
      return true;
    }
  })();
  const motionAllowed =
    typeof window.matchMedia === 'function'
      ? !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : true;
  const changed = previous.current !== value;
  const direction =
    previous.current !== null && value !== null && value > previous.current
      ? 'flash-up'
      : previous.current !== null && value !== null && value < previous.current
        ? 'flash-down'
        : '';
  previous.current = value;
  const stale = quoteFreshness(updatedAt, now) === 'stale';
  const timeText = timestamp(updatedAt);
  const text =
    value === null
      ? 'n/a'
      : field === 'LTP'
        ? value.toLocaleString('en-IN', { maximumFractionDigits: 2 })
        : value.toLocaleString('en-IN');
  return (
    <span
      className={[
        stale ? 'stale-cell' : '',
        changed && flashSetting && motionAllowed ? direction : '',
      ]
        .filter(Boolean)
        .join(' ')}
      title={updatedAt === null ? `${field}: timestamp unavailable` : `${field}: updated ${timeText}`}
      aria-label={`${strike} ${side}, ${field} ${text}, ${stale ? `stale, updated ${timeText}` : 'updated ' + timeText}`}
    >
      {text}
      {stale ? <span aria-label={`Updated ${timeText}`}> clock</span> : null}
    </span>
  );
});

interface SideProps {
  contract: OptionContract | null;
  quote: InstrumentQuote | undefined;
  side: 'CE' | 'PE';
  strike: number;
  spot: number | null;
  now: number;
  oiMax: number;
  onBasket: (contract: OptionContract, side: 'BUY' | 'SELL') => void;
}

const ChainSide = memo(function ChainSide({
  contract,
  quote,
  side,
  strike,
  spot,
  now,
  oiMax,
  onBasket,
}: SideProps): React.JSX.Element {
  const itm = contract !== null && spot !== null && (side === 'CE' ? strike < spot : strike > spot);
  const oi = quote?.oi ?? null;
  const oiWidth = oi !== null && oiMax > 0 ? Math.max(0, Math.min(100, (oi / oiMax) * 100)) : 0;
  const tag = '—';
  return (
    <>
      <td className={itm ? 'itm-cell' : undefined}>
        <QuoteValueCell
          value={quote?.ltp ?? null}
          updatedAt={quote?.ltpAt ?? null}
          now={now}
          field="LTP"
          contractLabel={contract?.tradingsymbol ?? 'missing'}
          side={side}
          strike={strike}
        />
        {contract === null ? null : (
          <div className="row-actions">
            <button type="button" onClick={() => onBasket(contract, 'BUY')}>Buy</button>
            <button type="button" onClick={() => onBasket(contract, 'SELL')}>Sell</button>
          </div>
        )}
      </td>
      <td className={itm ? 'itm-cell oi-cell' : 'oi-cell'} aria-label={`${strike} ${side} OI ${oi?.toLocaleString('en-IN') ?? 'n/a'}`}>
        <span className="oi-bar" aria-hidden="true">
          <span style={{ width: `${side === 'CE' ? oiWidth : oiWidth}%` }} />
        </span>
        <QuoteValueCell
          value={oi}
          updatedAt={quote?.oiAt ?? null}
          now={now}
          field="OI"
          contractLabel={contract?.tradingsymbol ?? 'missing'}
          side={side}
          strike={strike}
        />
        <span className="tag" aria-label={`${side} build-up unavailable`}>{tag}</span>
      </td>
      <td className={itm ? 'itm-cell' : undefined}>
        <QuoteValueCell
          value={quote?.volume ?? null}
          updatedAt={quote?.volumeAt ?? null}
          now={now}
          field="Volume"
          contractLabel={contract?.tradingsymbol ?? 'missing'}
          side={side}
          strike={strike}
        />
      </td>
    </>
  );
});

interface ChainRowProps {
  row: OptionChainRow;
  callQuote: InstrumentQuote | undefined;
  putQuote: InstrumentQuote | undefined;
  spot: number | null;
  now: number;
  oiMax: number;
  onBasket: (contract: OptionContract, side: 'BUY' | 'SELL') => void;
}

export const ChainRow = memo(function ChainRow({
  row,
  callQuote,
  putQuote,
  spot,
  now,
  oiMax,
  onBasket,
}: ChainRowProps): React.JSX.Element {
  return (
    <tr data-atm={row.isAtm ? 'true' : 'false'}>
      <ChainSide contract={row.call} quote={callQuote} side="CE" strike={row.strike} spot={spot} now={now} oiMax={oiMax} onBasket={onBasket} />
      <th scope="row" className={row.isAtm ? 'atm-strike' : undefined} aria-current={row.isAtm ? 'true' : undefined}>
        {row.strike.toLocaleString('en-IN')}
        {row.isAtm ? ' ◆ ATM' : ''}
      </th>
      <ChainSide contract={row.put} quote={putQuote} side="PE" strike={row.strike} spot={spot} now={now} oiMax={oiMax} onBasket={onBasket} />
    </tr>
  );
});

function submitBasket(apiKey: string, orders: BasketAction[]): void {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = 'https://kite.zerodha.com/connect/basket';
  form.target = '_blank';
  const fields: Record<string, string> = {
    api_key: apiKey,
    data: JSON.stringify(orders),
  };
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
  form.remove();
}

export function LiveOptionChainTable({
  rows,
  quotes,
  spot,
  now,
  getBasketApiKey,
}: {
  rows: readonly OptionChainRow[];
  quotes: Readonly<Record<number, InstrumentQuote>>;
  spot: number | null;
  now: number;
  getBasketApiKey: () => Promise<string | null>;
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [basketContract, setBasketContract] = useState<{ contract: OptionContract; side: 'BUY' | 'SELL' } | null>(null);
  const [lots, setLots] = useState(1);
  const virtualize = shouldVirtualizeRows(rows.length);
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 44,
    overscan: 10,
    enabled: virtualize,
  });
  const virtualRows = virtualize ? rowVirtualizer.getVirtualItems() : rows.map((_, index) => ({ index, start: index * 44, size: 44, key: index }));
  const oiMax = useMemo(() => {
    let maximum = 0;
    for (const row of rows) {
      for (const contract of [row.call, row.put]) {
        if (contract === null) continue;
        maximum = Math.max(maximum, quotes[contract.instrumentToken]?.oi ?? 0);
      }
    }
    return maximum;
  }, [quotes, rows]);
  const openBasket = useCallback((contract: OptionContract, side: 'BUY' | 'SELL'): void => {
    setLots(1);
    setBasketContract({ contract, side });
  }, []);
  const confirmBasket = async (): Promise<void> => {
    if (basketContract === null) return;
    const apiKey = await getBasketApiKey();
    if (apiKey === null) {
      setBasketContract(null);
      return;
    }
    const { contract, side } = basketContract;
    const lotSize = contract.lotSize ?? 1;
    const quantity = Math.max(1, lots) * lotSize;
    const ltp = quotes[contract.instrumentToken]?.ltp ?? 0;
    submitBasket(apiKey, [{
      exchange: contract.exchange ?? 'NFO',
      tradingsymbol: contract.tradingsymbol,
      transactionType: side,
      quantity,
      orderType: 'LIMIT',
      price: ltp,
      product: 'NRML',
      variety: 'regular',
      validity: 'DAY',
      readonly: false,
    }]);
    setBasketContract(null);
  };

  return (
    <>
      <div ref={scrollRef} className="chain-scroll" data-virtualized={virtualize ? 'true' : 'false'} role="region" aria-label="Scrollable option chain">
        <table aria-label="Option chain" data-testid="option-chain-table">
          <thead>
            <tr>
              <th scope="col" colSpan={3}>Call (CE)</th>
              <th scope="col">Strike</th>
              <th scope="col" colSpan={3}>Put (PE)</th>
            </tr>
            <tr>
              <th scope="col">LTP / action</th>
              <th scope="col">OI / tag</th>
              <th scope="col">Volume</th>
              <th scope="col">Price</th>
              <th scope="col">LTP / action</th>
              <th scope="col">OI / tag</th>
              <th scope="col">Volume</th>
            </tr>
          </thead>
          <tbody>
            {virtualize ? <tr aria-hidden="true" style={{ height: virtualRows[0]?.start ?? 0 }} /> : null}
            {virtualRows.map((virtualRow) => {
              const row = rows[virtualRow.index];
              return row === undefined ? null : (
                <ChainRow
                  key={row.strike}
                  row={row}
                  callQuote={row.call === null ? undefined : quotes[row.call.instrumentToken]}
                  putQuote={row.put === null ? undefined : quotes[row.put.instrumentToken]}
                  spot={spot}
                  now={now}
                  oiMax={oiMax}
                  onBasket={openBasket}
                />
              );
            })}
            {virtualize ? (
              <tr aria-hidden="true" style={{ height: rowVirtualizer.getTotalSize() - ((virtualRows.at(-1)?.start ?? 0) + (virtualRows.at(-1)?.size ?? 0)) }} />
            ) : null}
          </tbody>
        </table>
      </div>
      <Modal open={basketContract !== null} title="Open in Kite" onClose={() => setBasketContract(null)}>
        {basketContract === null ? null : (
          <>
            <p>
              <strong>{basketContract.side}</strong> {basketContract.contract.tradingsymbol}
            </p>
            <p>This opens Kite&apos;s official basket window. You review, edit, and place or cancel the order yourself. This tool never submits the order.</p>
            <label>
              Lots
              <input className="input" type="number" min={1} max={10} value={lots} onChange={(event) => setLots(Math.max(1, Math.min(10, Number(event.currentTarget.value) || 1)))} />
            </label>
            <button type="button" className="button button-primary" onClick={() => void confirmBasket()}>Open in Kite</button>
          </>
        )}
      </Modal>
    </>
  );
}
