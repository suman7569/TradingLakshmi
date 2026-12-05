// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiSetupStatus } from '@ocl/shared';
import { AI_CONFIG } from '../../src/config/aiConfig';
import { defaultAiSettings } from '../../src/core/ai/settings';
import { normalizeAiUsage, type AiUsageRepository } from '../../src/core/ai/usage';
import { AiSettingsSection } from '../../src/options/ai/AiSettingsSection';
import { testGeminiKey, type AiSettingsApi } from '../../src/options/ai/aiSettingsApi';
import './domMatchers';
import { expectAxePass } from './axeReview';

afterEach(() => {
  cleanup();
});

function setupStatus(overrides: Partial<AiSetupStatus> = {}): AiSetupStatus {
  return {
    settings: defaultAiSettings(),
    hasKey: false,
    vaultUnlocked: true,
    ...overrides,
  };
}

function createApi(current = setupStatus()): AiSettingsApi {
  const enabled: AiSetupStatus = {
    ...current,
    settings: {
      ...current.settings,
      enabled: true,
      tier: 'PAID',
      modelId: AI_CONFIG.model.id,
      freeTierWarningVersion: AI_CONFIG.freeTierWarning.textVersion,
      freeTierWarningAckAt: '2026-12-04T12:00:00.000Z',
      keyLast4: '1234',
    },
    hasKey: true,
  };
  return {
    status: vi.fn(() => Promise.resolve(current)),
    testKey: vi.fn(() => Promise.resolve()),
    enable: vi.fn(() => Promise.resolve(enabled)),
    disable: vi.fn(() => Promise.resolve(current)),
    setKillSwitch: vi.fn((killSwitch: boolean) =>
      Promise.resolve({
        ...current,
        settings: { ...current.settings, killSwitch },
      }),
    ),
    removeKey: vi.fn(() => Promise.resolve(current)),
  };
}

function usageRepository(): AiUsageRepository {
  const usage = {
    ...normalizeAiUsage(undefined, Date.now()),
    requests: 12,
    tokensActual: 1200,
    tokensEstimated: 250,
  };
  return {
    read: vi.fn(() => Promise.resolve(usage)),
    save: vi.fn(() => Promise.resolve()),
  };
}

describe('Step 8.1 Gemini setup', () => {
  it('discloses the terms and exact context fields while remaining off and opt-in unchecked', async () => {
    const api = createApi();
    const { container } = render(
      <AiSettingsSection api={api} usageRepository={usageRepository()} />,
    );

    expect(await screen.findByText(/AI explanations are currently OFF/i)).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: /want to enable AI explanations/i }),
    ).not.toBeChecked();
    expect(screen.getByLabelText('Gemini API key')).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText('Gemini model ID')).toHaveValue(AI_CONFIG.model.id);
    expect(screen.getByRole('link', { name: "Read Google's Gemini API terms" })).toHaveAttribute(
      'href',
      AI_CONFIG.freeTierWarning.termsUrl,
    );
    expect(
      screen.getByText(/human reviewers may read, annotate, and process prompts/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/ask Chrome for optional permission to connect to Google/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/schemaVersion/)).toBeInTheDocument();
    expect(screen.getByText(/largestOiChanges/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Test key' })).toBeDisabled();
    await expectAxePass(container, 'Gemini AI setup');
  });

  it('requires explicit consent and a successful key test before saving to the vault', async () => {
    const user = userEvent.setup();
    const api = createApi();
    render(<AiSettingsSection api={api} usageRepository={usageRepository()} />);
    const consent = await screen.findByRole('checkbox', {
      name: /want to enable AI explanations/i,
    });
    const keyField = screen.getByLabelText('Gemini API key');
    const modelField = screen.getByLabelText('Gemini model ID');

    await user.click(consent);
    await user.type(keyField, 'gemini-test-key-1234');
    expect(screen.getByRole('button', { name: 'Test key' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enable AI and save key' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Test key' }));
    await waitFor(() => {
      expect(vi.mocked(api.testKey).mock.calls).toContainEqual([
        'gemini-test-key-1234',
        AI_CONFIG.model.id,
      ]);
    });
    expect(
      await screen.findByText(/No generation request or market context was sent/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enable AI and save key' })).not.toBeDisabled();

    await user.selectOptions(screen.getByLabelText("Key's billing tier"), 'PAID');
    await user.click(screen.getByRole('button', { name: 'Enable AI and save key' }));

    await waitFor(() => {
      expect(vi.mocked(api.enable).mock.calls).toContainEqual([
        {
          apiKey: 'gemini-test-key-1234',
          modelId: AI_CONFIG.model.id,
          tier: 'PAID',
          freeTierWarningVersion: AI_CONFIG.freeTierWarning.textVersion,
          consentConfirmed: true,
        },
      ]);
    });
    expect(keyField).toHaveValue('');
    expect(await screen.findByText(/Saved key ending in \.\.\.1234/)).toBeInTheDocument();
    expect(await screen.findByText(/AI explanations are currently ON/i)).toBeInTheDocument();
    expect(modelField).toHaveValue(AI_CONFIG.model.id);
  });

  it('sends the API key only in the header and maps key/model validation errors', async () => {
    const requestHostPermission = vi.fn(() => Promise.resolve(true));
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
    await testGeminiKey('  gemini-test-key-1234  ', AI_CONFIG.model.id, {
      requestHostPermission,
      fetch: fetchImpl,
    });

    expect(requestHostPermission).toHaveBeenCalledOnce();
    const [requestUrl, requestInit] = fetchImpl.mock.calls[0] ?? [];
    expect(requestUrl).toBeInstanceOf(URL);
    expect((requestUrl as URL).search).toBe('');
    expect(requestInit?.headers).toEqual({ 'x-goog-api-key': 'gemini-test-key-1234' });
    expect(requestInit?.redirect).toBe('error');

    for (const [status, message] of [
      [400, /rejected this API key/],
      [404, /could not find this model ID/],
    ] as const) {
      const fetchError = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
      await expect(
        testGeminiKey('gemini-test-key-1234', AI_CONFIG.model.id, {
          requestHostPermission: () => Promise.resolve(true),
          fetch: fetchError,
        }),
      ).rejects.toThrow(message);
    }
  });

  it('does not contact Google if the optional host permission is declined', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(
      testGeminiKey('gemini-test-key-1234', AI_CONFIG.model.id, {
        requestHostPermission: () => Promise.resolve(false),
        fetch: fetchImpl,
      }),
    ).rejects.toThrow(/no request was sent/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('shows locally stored counters and persists the emergency kill switch', async () => {
    const user = userEvent.setup();
    const current = setupStatus({
      settings: { ...defaultAiSettings(), enabled: true },
      hasKey: true,
    });
    const api = createApi(current);
    render(<AiSettingsSection api={api} usageRepository={usageRepository()} />);

    expect(await screen.findByText(/Requests: 12/)).toBeInTheDocument();
    expect(screen.getByText(/1,200 actual \+ ~250 estimated/)).toBeInTheDocument();
    const killSwitch = await screen.findByRole('checkbox', {
      name: 'Emergency AI kill switch',
    });
    await user.click(killSwitch);
    await waitFor(() => {
      expect(api.setKillSwitch).toHaveBeenCalledWith(true);
    });
    expect(killSwitch).toBeChecked();
  });
});
