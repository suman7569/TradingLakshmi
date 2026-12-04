// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App as SettingsApp } from '../../src/options/App';
import { DEFAULT_APP_SETTINGS, settingsExport, settingsImport } from '../../src/core/settings';
import { OnboardingTour } from '../../src/sidepanel/onboarding/OnboardingTour';
import './domMatchers';
import { expectAxePass } from './axeReview';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('Step 7.5 settings and onboarding', () => {
  it('exports and imports the complete settings schema', () => {
    const text = settingsExport(DEFAULT_APP_SETTINGS);
    expect(JSON.parse(text)).toHaveProperty('type', 'option-chain-learning-tool-settings');
    expect(settingsImport(text)).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('renders accessible settings, AI placeholder, data controls, disclaimer and source versions', async () => {
    const { container } = render(<SettingsApp />);
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Strikes each side' })).toBeInTheDocument();
    expect(
      screen.getByRole('spinbutton', { name: 'Re-center threshold (strikes)' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('spinbutton', { name: 'Tick batch interval (ms)' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('spinbutton', { name: 'Snapshot interval (seconds)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Retention (days)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Configure AI (coming in Phase 8)' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Export settings JSON' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear local data' })).toBeInTheDocument();
    expect(screen.getByText(/Kite config: checked 2026-11-29/)).toBeInTheDocument();
    expect(screen.getByText(/Educational use only/i)).toBeInTheDocument();
    await expectAxePass(container, 'settings and about/disclaimer');
  });

  it('persists theme and flash settings', () => {
    render(<SettingsApp />);
    const theme = screen.getByRole('combobox', { name: 'Theme' });
    fireEvent.change(theme, { target: { value: 'dark' } });
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');

    const flash = screen.getByRole('checkbox', { name: /Flash cells on change/ });
    fireEvent.click(flash);
    expect(flash).not.toBeChecked();
  });

  it('passes axe on the onboarding tour and persists completion', async () => {
    const close = vi.fn();
    const { container } = render(<OnboardingTour open onClose={close} />);
    expect(screen.getByRole('dialog', { name: 'Welcome tour 1 of 4' })).toBeInTheDocument();
    await expectAxePass(container, 'onboarding tour');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await expectAxePass(container, 'onboarding tour step 2');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await expectAxePass(container, 'onboarding tour step 3');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await expectAxePass(container, 'onboarding tour step 4');
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(localStorage.getItem('ui.onboarding.completed')).toBe('completed');
    expect(close).toHaveBeenCalled();
  });
});
