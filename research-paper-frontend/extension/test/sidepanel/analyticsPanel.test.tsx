// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstrumentQuote, OptionContract } from '../../src/core/market/optionChain';
import { AnalyticsPanel } from '../../src/sidepanel/market/AnalyticsPanel';
import type { AiExplainRequest } from '../../src/sidepanel/ai/AiPanel';
import './domMatchers';
import { expectAxePass } from './axeReview';

const contracts: OptionContract[] = [
  {
    instrumentToken: 1,
    tradingsymbol: 'NIFTY24400CE',
    strike: 24_400,
    side: 'CE',
    exchange: 'NFO',
    lotSize: 75,
  },
  {
    instrumentToken: 2,
    tradingsymbol: 'NIFTY24400PE',
    strike: 24_400,
    side: 'PE',
    exchange: 'NFO',
    lotSize: 75,
  },
  {
    instrumentToken: 3,
    tradingsymbol: 'NIFTY24500CE',
    strike: 24_500,
    side: 'CE',
    exchange: 'NFO',
    lotSize: 75,
  },
  {
    instrumentToken: 4,
    tradingsymbol: 'NIFTY24500PE',
    strike: 24_500,
    side: 'PE',
    exchange: 'NFO',
    lotSize: 75,
  },
];

function quote(ltp: number, oi: number): InstrumentQuote {
  return {
    ltp,
    ltpAt: Date.UTC(2026, 11, 4, 10, 0),
    ltpSource: 'ws',
    oi,
    oiAt: Date.UTC(2026, 11, 4, 10, 0),
    oiSource: 'ws',
    volume: 100,
    volumeAt: Date.UTC(2026, 11, 4, 10, 0),
    volumeSource: 'ws',
  };
}

afterEach(cleanup);

describe('Step 7.4 analytics panel', () => {
  it('shows PCR, max pain and distance, S/R, build-up, stance reasons and dataAsOf', async () => {
    const asOf = Date.UTC(2026, 11, 4, 10, 30);
    const { container } = render(
      <AnalyticsPanel
        underlying="NIFTY"
        underlyingExchange="NSE"
        expiry="2026-12-10"
        oiUnit="UNITS"
        contracts={contracts}
        quotes={{
          1: quote(100, 500),
          2: quote(90, 800),
          3: quote(80, 1_200),
          4: quote(120, 600),
        }}
        spot={24500}
        asOf={asOf}
        freshness={{ status: 'LIVE', ageSeconds: 3 }}
        marketStatus="OPEN"
        excludeRawPrices={true}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Analytics' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'PCR' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Max pain' })).toBeInTheDocument();
    expect(screen.getByText(/from spot/i)).toBeInTheDocument();
    expect(screen.getByText(/Support:/)).toBeInTheDocument();
    expect(screen.getByText(/Resistance:/)).toBeInTheDocument();
    expect(screen.getByText(/CE: LB/)).toBeInTheDocument();
    expect(screen.getByText(/Why/)).toBeInTheDocument();
    expect(screen.getAllByText(/Data as of/i).length).toBeGreaterThanOrEqual(5);
    await expectAxePass(container, 'analytics and charts');
  });

  it('provides formula references and table alternatives for all charts', () => {
    render(
      <AnalyticsPanel
        underlying="NIFTY"
        underlyingExchange="NSE"
        expiry="2026-12-10"
        oiUnit="UNITS"
        contracts={contracts}
        quotes={{
          1: quote(100, 500),
          2: quote(90, 800),
          3: quote(80, 1_200),
          4: quote(120, 600),
        }}
        spot={24500}
        asOf={Date.UTC(2026, 11, 4, 10, 30)}
        freshness={{ status: 'LIVE', ageSeconds: 3 }}
        marketStatus="OPEN"
        excludeRawPrices={true}
      />,
    );

    expect(screen.getAllByText('How is this calculated?').length).toBe(5);
    expect(
      screen.getByRole('img', { name: 'Call and put open interest by strike' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('figure', { name: 'OI change chart' })).toBeInTheDocument();
    expect(screen.getByRole('figure', { name: 'Intraday OI trend chart' })).toBeInTheDocument();
    expect(screen.getAllByText(/View .* as table/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('link', { name: 'visx' })).toHaveAttribute(
      'href',
      'https://airbnb.io/visx',
    );
  });

  it('sends chain and each metric Explain action with the selected context', async () => {
    const onExplain = vi.fn<(request: AiExplainRequest) => void>();
    const user = userEvent.setup();
    render(
      <AnalyticsPanel
        underlying="NIFTY"
        underlyingExchange="NSE"
        expiry="2026-12-10"
        oiUnit="UNITS"
        contracts={contracts}
        quotes={{
          1: quote(100, 500),
          2: quote(90, 800),
          3: quote(80, 1_200),
          4: quote(120, 600),
        }}
        spot={24500}
        asOf={Date.UTC(2026, 11, 4, 10, 30)}
        freshness={{ status: 'LIVE', ageSeconds: 3 }}
        marketStatus="OPEN"
        excludeRawPrices={true}
        onExplain={onExplain}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Explain chain' }));
    await user.click(screen.getByRole('button', { name: 'Explain PCR' }));
    await user.click(screen.getByRole('button', { name: 'Explain Max pain' }));
    await user.click(screen.getByRole('button', { name: 'Explain Support / resistance' }));
    await user.click(screen.getByRole('button', { name: 'Explain Build-up summary' }));
    await user.click(screen.getByRole('button', { name: 'Explain Stance' }));

    const context = onExplain.mock.calls[0]?.[0].context;
    expect(context).toMatchObject({
      underlying: { symbol: 'NIFTY', exchange: 'NSE' },
      expiry: '2026-12-10',
      freshness: { status: 'LIVE', ageSeconds: 3 },
    });
    expect(onExplain.mock.calls.map(([request]) => request.template)).toEqual([
      'explain-chain',
      'explain-metric',
      'explain-metric',
      'explain-metric',
      'explain-metric',
      'explain-metric',
    ]);
    expect(
      onExplain.mock.calls
        .slice(1)
        .map(([request]) => (request.template === 'explain-metric' ? request.metric : null)),
    ).toEqual(['PCR_OI', 'MAX_PAIN', 'SUPPORT_RESISTANCE', 'BUILD_UP', 'STANCE']);
    expect(onExplain.mock.calls.every(([request]) => request.context === context)).toBe(true);
  });
});
