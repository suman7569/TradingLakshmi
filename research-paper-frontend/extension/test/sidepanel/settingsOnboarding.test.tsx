// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App as SettingsApp } from '../../src/options/App';
import type { AiSettingsApi } from '../../src/options/ai/aiSettingsApi';
import { AI_CONFIG } from '../../src/config/aiConfig';
import { DEFAULT_APP_SETTINGS, settingsExport, settingsImport } from '../../src/core/settings';
import { defaultAiSettings } from '../../src/core/ai/settings';
import { normalizeAiUsage, type AiUsageRepository } from '../../src/core/ai/usage';
import { OnboardingTour } from '../../src/sidepanel/onboarding/OnboardingTour';
import './domMatchers';
import { expectAxePass } from './axeReview';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function aiApi(): AiSettingsApi {
  const status = {
    settings: defaultAiSettings(),
    hasKey: false,
    vaultUnlocked: true,
  };
  return {
    status: () => Promise.resolve(status),
    testKey: () => Promise.resolve(),
    enable: () => Promise.resolve(status),
    disable: () => Promise.resolve(status),
    setKillSwitch: () => Promise.resolve(status),
    removeKey: () => Promise.resolve(status),
  };
}

function aiUsageRepository(): AiUsageRepository {
  return {
    read: () => Promise.resolve(normalizeAiUsage(undefined, Date.now())),
    save: () => Promise.resolve(),
  };
}

describe('Step 7.5 settings and onboarding', () => {
  it('exports and imports the complete settings schema', () => {
    const text = settingsExport(DEFAULT_APP_SETTINGS);
    expect(JSON.parse(text)).toHaveProperty('type', 'option-chain-learning-tool-settings');
    expect(settingsImport(text)).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('renders accessible settings, AI setup, data controls, disclaimer and source versions', async () => {
    const { container } = render(
      <SettingsApp aiApi={aiApi()} aiUsageRepository={aiUsageRepository()} />,
    );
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
    expect(
      screen.getByRole('heading', { name: 'AI Explanations (optional, OFF by default)' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Gemini model ID')).toHaveValue(AI_CONFIG.model.id);
    expect(screen.getByRole('button', { name: 'Export settings JSON' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear local data' })).toBeInTheDocument();
    expect(screen.getByText(/Kite config: checked 2026-11-29/)).toBeInTheDocument();
    expect(screen.getByText(/Educational use only/i)).toBeInTheDocument();
    await expectAxePass(container, 'settings and about/disclaimer');
  });

  it('persists theme and flash settings', () => {
    render(<SettingsApp aiApi={aiApi()} aiUsageRepository={aiUsageRepository()} />);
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
