// @vitest-environment jsdom
// Step 5.1: Instrument list card - each loader state, progress, skipped rows, "connect Kite first",
// failure + retry, live updates.
import type { InstrumentsStatus } from '@ocl/shared';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { InstrumentsSection } from '../../src/sidepanel/market/InstrumentsSection';
import { type MarketDeps, MarketProvider } from '../../src/sidepanel/market/marketApi';
import './domMatchers';

const st = (extra: Partial<InstrumentsStatus>): InstrumentsStatus => ({
  state: 'IDLE',
  activeDate: null,
  targetDate: null,
  exchanges: [],
  error: null,
  nextAttemptAt: null,
  updatedAt: 0,
  ...extra,
});
const ex = (
  exchange: string,
  state: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED',
  rows = 0,
  badRows = 0,
) => ({
  exchange,
  state,
  rows,
  badRows,
  bytes: 2_500_000,
  totalBytes: 5_000_000,
});

function setup(initial: InstrumentsStatus) {
  let current = initial;
  const calls: { type: string; payload: unknown }[] = [];
  let onChange: (() => void) | null = null;
  const deps: MarketDeps = {
    request: ((type: string, payload: unknown) => {
      calls.push({ type, payload });
      if (type === 'market.instruments.load')
        current = st({
          state: 'RUNNING',
          targetDate: '2026-11-30',
          exchanges: [ex('NSE', 'RUNNING')],
        });
      return Promise.resolve(current);
    }) as MarketDeps['request'],
    subscribeInstruments: (cb) => {
      onChange = cb;
      return () => {
        onChange = null;
      };
    },
  };
  const user = userEvent.setup();
  render(
    <MarketProvider value={deps}>
      <InstrumentsSection />
    </MarketProvider>,
  );
  return {
    user,
    calls,
    push: async (s: InstrumentsStatus) => {
      current = s;
      await act(async () => {
        onChange?.();
        await Promise.resolve();
      });
    },
  };
}

afterEach(() => {
  cleanup();
});

describe('instrument list card', () => {
  it('NEEDS_KITE: says "Connect Kite first", no download button', async () => {
    setup(st({ state: 'NEEDS_KITE', targetDate: '2026-11-30' }));
    expect(await screen.findByTestId('instruments-state')).toHaveTextContent('Connect Kite first');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('RUNNING: per-exchange progress bar + rows; updates live from the worker', async () => {
    const { push } = setup(
      st({
        state: 'RUNNING',
        targetDate: '2026-11-30',
        exchanges: [ex('NSE', 'DONE', 7, 3), ex('NFO', 'RUNNING', 1200)],
      }),
    );
    expect(await screen.findByTestId('instruments-state')).toHaveTextContent(
      'Downloading the instrument list for 2026-11-30',
    );
    const nfo = screen
      .getAllByTestId('instruments-exchange')
      .find((e) => e.getAttribute('data-exchange') === 'NFO');
    if (nfo === undefined) throw new Error('NFO row missing');
    expect(nfo).toHaveTextContent('1,200 rows, 2.5 MB');
    expect(within(nfo).getByRole('progressbar', { name: 'NFO download' })).toHaveAttribute(
      'value',
      '50',
    );
    expect(screen.getAllByTestId('instruments-exchange')[0]).toHaveTextContent(
      '7 rows (3 skipped)',
    );
    await push(
      st({
        state: 'DONE',
        activeDate: '2026-11-30',
        exchanges: [ex('NSE', 'DONE', 7, 3), ex('NFO', 'DONE', 12, 4)],
      }),
    );
    expect(screen.getByTestId('instruments-state')).toHaveTextContent(
      'Instrument list of 2026-11-30 is ready.',
    );
  });

  it('FAILED: our message + next automatic try; old list stays; "Try again now" resumes', async () => {
    const { user, calls } = setup(
      st({
        state: 'FAILED',
        activeDate: '2026-11-29',
        targetDate: '2026-11-30',
        error: 'KITE_SERVER_ERROR',
        nextAttemptAt: Date.now() + 900_000,
        exchanges: [ex('NSE', 'DONE', 7), ex('NFO', 'FAILED')],
      }),
    );
    expect(await screen.findByTestId('instruments-state')).toHaveTextContent(
      'the list of 2026-11-29 stays in use',
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Kite returned an error. Next automatic try at',
    );
    await user.click(screen.getByRole('button', { name: 'Try again now' }));
    expect(calls.find((c) => c.type === 'market.instruments.load')?.payload).toEqual({
      force: false,
    });
    expect(screen.getByTestId('instruments-state')).toHaveAttribute('data-state', 'RUNNING');
  });

  it('DONE: "Download again" forces a reload; IDLE: "Download now"', async () => {
    const { user, calls } = setup(st({ state: 'DONE', activeDate: '2026-11-30' }));
    await user.click(await screen.findByRole('button', { name: 'Download again' }));
    expect(calls.find((c) => c.type === 'market.instruments.load')?.payload).toEqual({
      force: true,
    });
    cleanup();
    setup(st({ state: 'IDLE' }));
    expect(await screen.findByRole('button', { name: 'Download now' })).toBeInTheDocument();
  });
});
