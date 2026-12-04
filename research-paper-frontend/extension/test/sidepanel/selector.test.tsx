// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UniverseUnderlying } from '@ocl/shared';
import {
  sortExpiriesNearestFirst,
  UnderlyingExpirySelectors,
} from '../../src/sidepanel/market/Selector';
import './domMatchers';
import { expectAxePass } from './axeReview';

const underlyings: UniverseUnderlying[] = [
  {
    symbol: 'RELIANCE',
    exchange: 'NFO',
    underlyingExchange: 'NSE',
    kind: 'STOCK',
    expiries: [
      { date: '2026-12-29', kind: 'MONTHLY' },
      { date: '2026-12-10', kind: 'WEEKLY' },
    ],
    strikes: [1300],
    lotSize: 250,
    lotSizes: {},
    tickSize: 0.05,
    tickSizes: {},
    strikeGapMap: {},
  },
  {
    symbol: 'NIFTY',
    exchange: 'NFO',
    underlyingExchange: 'NSE',
    kind: 'INDEX',
    expiries: [
      { date: '2026-12-29', kind: 'MONTHLY' },
      { date: '2026-12-08', kind: 'WEEKLY' },
    ],
    strikes: [24000],
    lotSize: 75,
    lotSizes: {},
    tickSize: 0.05,
    tickSizes: {},
    strikeGapMap: {},
  },
];

beforeEach(() => {
  localStorage.clear();
});
afterEach(cleanup);

describe('Step 7.2 underlying and expiry selectors', () => {
  it('sorts expiries nearest first and shows weekly/monthly labels from Step 5.2 data', async () => {
    expect(
      sortExpiriesNearestFirst(underlyings[1]?.expiries ?? []).map((item) => [
        item.date,
        item.kind,
      ]),
    ).toEqual([
      ['2026-12-08', 'WEEKLY'],
      ['2026-12-29', 'MONTHLY'],
    ]);

    const { container } = render(
      <UnderlyingExpirySelectors
        underlyings={underlyings}
        underlying="NFO:NIFTY"
        expiry="2026-12-08"
        onUnderlyingChange={vi.fn()}
        onExpiryChange={vi.fn()}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Underlying' })).toHaveValue('NFO:NIFTY');
    expect(screen.getByRole('option', { name: '2026-12-08 (WEEKLY)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '2026-12-29 (MONTHLY)' })).toBeInTheDocument();
    await expectAxePass(container, 'underlying and expiry selectors');
  });

  it('supports search, arrow navigation, Enter selection, Escape close, and favourites', async () => {
    const user = userEvent.setup();
    const onUnderlyingChange = vi.fn();
    render(
      <UnderlyingExpirySelectors
        underlyings={underlyings}
        underlying="NFO:NIFTY"
        expiry="2026-12-08"
        onUnderlyingChange={onUnderlyingChange}
        onExpiryChange={() => undefined}
      />,
    );

    const input = screen.getByRole('combobox', { name: 'Underlying' });
    await user.click(input);
    await user.clear(input);
    await user.type(input, 'rel');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onUnderlyingChange).toHaveBeenCalledWith('NFO:RELIANCE');

    await user.click(screen.getByRole('combobox', { name: 'Underlying' }));
    await user.keyboard('{Escape}');
    expect(input).toHaveAttribute('aria-expanded', 'false');

    const favourite = screen.getByRole('button', { name: 'Add underlying to favourites' });
    await user.click(favourite);
    expect(
      screen.getByRole('button', { name: 'Remove underlying from favourites' }),
    ).toBeInTheDocument();
  });

  it('navigates the picker and reaches expiry using keyboard input only', async () => {
    const user = userEvent.setup();
    const onUnderlyingChange = vi.fn();
    render(
      <UnderlyingExpirySelectors
        underlyings={underlyings}
        underlying="NFO:NIFTY"
        expiry="2026-12-08"
        onUnderlyingChange={onUnderlyingChange}
        onExpiryChange={vi.fn()}
      />,
    );

    await user.tab();
    const input = screen.getByRole('combobox', { name: 'Underlying' });
    expect(document.activeElement).toBe(input);
    await user.keyboard('rel');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onUnderlyingChange).toHaveBeenCalledWith('NFO:RELIANCE');

    await user.tab();
    const favourite = screen.getByRole('button', { name: 'Add underlying to favourites' });
    expect(document.activeElement).toBe(favourite);
    await user.keyboard('{Enter}');
    expect(
      screen.getByRole('button', { name: 'Remove underlying from favourites' }),
    ).toBeInTheDocument();

    await user.tab();
    const expiry = screen.getByRole('combobox', { name: 'Expiry' });
    expect(document.activeElement).toBe(expiry);
  });

  it('uses only supplied universe entries and nearest expiry data', () => {
    const onExpiryChange = vi.fn();
    render(
      <UnderlyingExpirySelectors
        underlyings={underlyings.slice(0, 1)}
        underlying="NFO:RELIANCE"
        expiry=""
        onUnderlyingChange={vi.fn()}
        onExpiryChange={onExpiryChange}
      />,
    );
    const expiry = screen.getByRole('combobox', { name: 'Expiry' });
    expect((expiry as HTMLSelectElement).disabled).toBe(false);
    fireEvent.change(expiry, { target: { value: '2026-12-10' } });
    expect(onExpiryChange).toHaveBeenCalledWith('2026-12-10');
  });
});
