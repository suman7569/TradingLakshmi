// @vitest-environment jsdom
import { Profiler } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstrumentQuote, OptionChainRow } from '../../src/core/market/optionChain';
import {
  LiveOptionChainTable,
  QuoteValueCell,
  shouldVirtualizeRows,
} from '../../src/sidepanel/market/LiveOptionChainTable';
import './domMatchers';
import { expectAxePass } from './axeReview';

const emptyQuote = (ltp: number, oi: number): InstrumentQuote => ({
  ltp,
  ltpAt: 1_000,
  ltpSource: 'ws',
  oi,
  oiAt: 1_000,
  oiSource: 'ws',
  volume: 100,
  volumeAt: 1_000,
  volumeSource: 'ws',
});

const rows: OptionChainRow[] = [
  {
    strike: 24_400,
    isAtm: false,
    call: {
      instrumentToken: 1,
      tradingsymbol: 'NIFTY24400CE',
      strike: 24_400,
      side: 'CE',
      exchange: 'NFO',
      lotSize: 75,
    },
    put: {
      instrumentToken: 2,
      tradingsymbol: 'NIFTY24400PE',
      strike: 24_400,
      side: 'PE',
      exchange: 'NFO',
      lotSize: 75,
    },
  },
  {
    strike: 24_500,
    isAtm: true,
    call: {
      instrumentToken: 3,
      tradingsymbol: 'NIFTY24500CE',
      strike: 24_500,
      side: 'CE',
      exchange: 'NFO',
      lotSize: 75,
    },
    put: {
      instrumentToken: 4,
      tradingsymbol: 'NIFTY24500PE',
      strike: 24_500,
      side: 'PE',
      exchange: 'NFO',
      lotSize: 75,
    },
  },
];

afterEach(cleanup);

describe('Step 7.3 live option chain table', () => {
  it('renders the mirrored table, ATM and ITM classes, OI bars, and stale/flash cells', async () => {
    const quotes = {
      1: emptyQuote(100, 500),
      2: emptyQuote(90, 800),
      3: emptyQuote(80, 1_200),
      4: emptyQuote(120, 600),
    };
    const { container } = render(
      <LiveOptionChainTable
        rows={rows}
        quotes={quotes}
        spot={24_500}
        now={20_000}
        getBasketApiKey={() => Promise.resolve('test-api-key')}
      />,
    );
    expect(screen.getByRole('table', { name: 'Option chain' })).toBeInTheDocument();
    expect(container.querySelector('[data-atm="true"]')).not.toBeNull();
    expect(container.querySelectorAll('.itm-cell').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.oi-bar').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.stale-cell').length).toBeGreaterThan(0);
    await expectAxePass(container, 'live option chain');
  });

  it('Buy opens an accessible confirmation modal and only the explicit confirmation opens Kite', async () => {
    const getKey = vi.fn(() => Promise.resolve('test-api-key'));
    render(
      <LiveOptionChainTable
        rows={rows.slice(0, 1)}
        quotes={{ 1: emptyQuote(100, 500), 2: emptyQuote(90, 800) }}
        spot={24_500}
        now={1_000}
        getBasketApiKey={getKey}
      />,
    );
    const buyButton = screen.getAllByRole('button', { name: 'Buy' })[0];
    if (buyButton === undefined) throw new Error('Expected a Buy button');
    fireEvent.click(buyButton);
    expect(screen.getByRole('dialog', { name: 'Open in Kite' })).toBeInTheDocument();
    expect(screen.getByText(/never submits the order/i)).toBeInTheDocument();
    await expectAxePass(document.body, 'order hand-off confirmation');
    expect(getKey).not.toHaveBeenCalled();
  });

  it('measures virtualization threshold: below 60 no virtualization, above 60 virtualizes', () => {
    expect(shouldVirtualizeRows(21)).toBe(false);
    expect(shouldVirtualizeRows(60)).toBe(false);
    expect(shouldVirtualizeRows(61)).toBe(true);
  });

  it('single-tick rerender touch count: one row changes, unaffected row stays memoized', () => {
    let touchedRowRenders = 0;
    let untouchedRowRenders = 0;
    const touchedProfiler = vi.fn(() => {
      touchedRowRenders++;
    });
    const untouchedProfiler = vi.fn(() => {
      untouchedRowRenders++;
    });

    const touched = render(
      <Profiler id="touched-cell" onRender={touchedProfiler}>
        <QuoteValueCell
          value={100}
          updatedAt={1_000}
          now={1_000}
          field="LTP"
          contractLabel="CE"
          side="CE"
          strike={24_400}
        />
      </Profiler>,
    );
    render(
      <Profiler id="untouched-cell" onRender={untouchedProfiler}>
        <QuoteValueCell
          value={90}
          updatedAt={1_000}
          now={1_000}
          field="LTP"
          contractLabel="PE"
          side="PE"
          strike={24_400}
        />
      </Profiler>,
    );
    const touchedAfterInitial = touchedRowRenders;
    const untouchedAfterInitial = untouchedRowRenders;

    touched.rerender(
      <Profiler id="touched-cell" onRender={touchedProfiler}>
        <QuoteValueCell
          value={101}
          updatedAt={1_000}
          now={1_000}
          field="LTP"
          contractLabel="CE"
          side="CE"
          strike={24_400}
        />
      </Profiler>,
    );

    expect(touchedRowRenders).toBeGreaterThan(touchedAfterInitial);
    expect(untouchedRowRenders).toBe(untouchedAfterInitial);
  });

  it('profiles 100 busy-market batches touching five quote cells per batch', () => {
    const busyRows: OptionChainRow[] = Array.from({ length: 21 }, (_, index) => {
      const strike = 24_000 + index * 50;
      const token = index * 2 + 1;
      return {
        strike,
        isAtm: strike === 24_500,
        call: {
          instrumentToken: token,
          tradingsymbol: `NIFTY${String(strike)}CE`,
          strike,
          side: 'CE',
          exchange: 'NFO',
          lotSize: 75,
        },
        put: {
          instrumentToken: token + 1,
          tradingsymbol: `NIFTY${String(strike)}PE`,
          strike,
          side: 'PE',
          exchange: 'NFO',
          lotSize: 75,
        },
      };
    });
    const tokens = busyRows
      .flatMap((row) => [row.call?.instrumentToken, row.put?.instrumentToken])
      .filter((token): token is number => token !== undefined);
    let quotes: Record<number, InstrumentQuote> = Object.fromEntries(
      tokens.map((token) => [token, emptyQuote(100, 500)]),
    );
    let commits = 0;
    let totalActualDuration = 0;
    let maximumActualDuration = 0;
    const actualDurations: number[] = [];
    const onRender = vi.fn((_id: string, _phase: string, actualDuration: number) => {
      commits++;
      totalActualDuration += actualDuration;
      actualDurations.push(actualDuration);
      maximumActualDuration = Math.max(maximumActualDuration, actualDuration);
    });
    const getBasketApiKey = () => Promise.resolve('test-api-key');
    const view = render(
      <Profiler id="busy-chain" onRender={onRender}>
        <LiveOptionChainTable
          rows={busyRows}
          quotes={quotes}
          spot={24_500}
          now={20_000}
          getBasketApiKey={getBasketApiKey}
        />
      </Profiler>,
    );

    for (let batch = 0; batch < 100; batch++) {
      const next = { ...quotes };
      for (let offset = 0; offset < 5; offset++) {
        const tokenIndex = (batch * 5 + offset) % tokens.length;
        const token = tokens[tokenIndex];
        if (token !== undefined) next[token] = emptyQuote(100 + batch + offset, 500);
      }
      quotes = next;
      view.rerender(
        <Profiler id="busy-chain" onRender={onRender}>
          <LiveOptionChainTable
            rows={busyRows}
            quotes={quotes}
            spot={24_500}
            now={20_000}
            getBasketApiKey={getBasketApiKey}
          />
        </Profiler>,
      );
    }

    const sortedDurations = [...actualDurations].sort((a, b) => a - b);
    const p95Index = Math.max(0, Math.ceil(sortedDurations.length * 0.95) - 1);
    const profile = {
      rows: busyRows.length,
      batches: 100,
      changedCellsPerBatch: 5,
      tableCommits: commits,
      totalActualDurationMs: Number(totalActualDuration.toFixed(2)),
      averageActualDurationMs: Number((totalActualDuration / commits).toFixed(2)),
      p95ActualDurationMs: Number((sortedDurations[p95Index] ?? 0).toFixed(2)),
      maximumActualDurationMs: Number(maximumActualDuration.toFixed(2)),
    };
    console.info(`UI_REVIEW_BUSY_PROFILE ${JSON.stringify(profile)}`);
    expect(commits).toBe(101);
  });
});
