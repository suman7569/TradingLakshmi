// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { epochAtLocal } from '../../src/core/kite/sessionExpiry';
import { openAppDb } from '../../src/core/idb/appDb';
import { MARKET_CALENDAR } from '../../src/core/market/marketStatus';
import { MarketStatusSection } from '../../src/sidepanel/market/MarketStatusSection';
import { captureLogger } from '../fakes/logger.fake';
import { IDBFactory } from 'fake-indexeddb';
import './domMatchers';
import { expectAxePass } from './axeReview';

const TZ = MARKET_CALENDAR.timeZone;
const closedSaturday = epochAtLocal('2026-12-05', '12:00', TZ);
const emptySnapshot = (ts: number) => ({
  v: 1 as const,
  underlying: 'NFO:NIFTY',
  expiry: '2026-12-10',
  ts,
  spot: 1,
  strikes: new Float64Array(0),
  ceOi: new Float64Array(0),
  peOi: new Float64Array(0),
  ceVol: new Float64Array(0),
  peVol: new Float64Array(0),
  ceLtp: new Float64Array(0),
  peLtp: new Float64Array(0),
  missing: new Uint8Array(0),
});

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

afterEach(() => {
  cleanup();
});

describe('market status panel', () => {
  it('shows exchange states and timestamps the latest saved snapshot with LIVE off when closed', async () => {
    const db = await openAppDb(captureLogger().logger);
    await db.put('oi_snapshots', emptySnapshot(epochAtLocal('2026-12-04', '10:29', TZ)));
    await db.put('oi_snapshots', emptySnapshot(epochAtLocal('2026-12-04', '10:30', TZ) + 15_000));
    db.close();

    const { container } = render(<MarketStatusSection now={() => closedSaturday} />);

    expect(await screen.findByTestId('market-session-NSE')).toHaveAttribute(
      'data-state',
      'holiday',
    );
    expect(screen.getByTestId('market-session-BSE')).toHaveAttribute('data-state', 'unknown');
    expect(screen.getByTestId('market-session-NFO')).toHaveAttribute('data-state', 'holiday');
    expect(screen.getByTestId('market-session-BFO')).toHaveAttribute('data-state', 'unknown');
    expect(screen.getByTestId('market-live-indicator')).toHaveTextContent('LIVE: OFF');
    expect(await screen.findByTestId('market-snapshot-time')).toHaveTextContent(
      'Last saved option-chain snapshot: as of',
    );
    expect(screen.getByTestId('market-snapshot-time')).toHaveTextContent('10:30:15');
    await expectAxePass(container, 'market status and saved snapshot');
  });

  it('shows no-snapshot state and calendar source dates in About', async () => {
    render(<MarketStatusSection now={() => closedSaturday} />);
    expect(await screen.findByTestId('market-live-indicator')).toHaveTextContent('LIVE: OFF');
    expect(screen.getByText('No saved option-chain snapshot is available.')).toBeInTheDocument();

    const user = userEvent.setup();
    const summary = screen.getByText('About market calendar');
    await user.click(summary);
    const details = screen.getByText('About market calendar').closest('details');
    if (details === null) throw new Error('About market calendar details missing');
    expect(within(details).getAllByText(/checked 2026-11-29/).length).toBeGreaterThan(0);
    expect(details).toHaveTextContent('Calendar v1');
    expect(details).toHaveTextContent('BSE 2026 holiday schedule');
  });

  it('does not show a LIVE label while the options market is open', () => {
    const openAt = epochAtLocal('2026-12-01', '10:00', TZ);
    render(<MarketStatusSection now={() => openAt} />);
    expect(screen.getByTestId('market-session-NFO')).toHaveAttribute('data-state', 'open');
    expect(screen.queryByTestId('market-live-indicator')).toBeNull();
  });
});
