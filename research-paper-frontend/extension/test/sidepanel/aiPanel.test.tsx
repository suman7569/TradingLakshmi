// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppError, type AiSetupStatus } from '@ocl/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_CONFIG } from '../../src/config/aiConfig';
import { AIContextSchema, buildAIContext, serializeAIContext } from '../../src/core/ai/aiContext';
import {
  EMPTY_AI_COOLDOWN,
  type AiCooldown,
  type AiCooldownRepository,
} from '../../src/core/ai/cooldown';
import { defaultAiSettings } from '../../src/core/ai/settings';
import { normalizeAiUsage, type AiUsage, type AiUsageRepository } from '../../src/core/ai/usage';
import type { GeminiClient } from '../../src/core/ai/geminiClient';
import d1Fixture from '../../../packages/analytics/test/fixtures/d1.json';
import { ChainSnapshotSchema, createAnalyticsSummary, ANALYTICS_CONFIG } from '@ocl/analytics';
import { AiPanel } from '../../src/sidepanel/ai/AiPanel';
import type { AiPanelApi } from '../../src/sidepanel/ai/aiPanelApi';
import { expectAxePass } from './axeReview';
import './domMatchers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const snapshot = ChainSnapshotSchema.parse(d1Fixture);
const aiContext = AIContextSchema.parse(
  buildAIContext({
    snapshot,
    summary: createAnalyticsSummary(snapshot),
    analyticsConfig: ANALYTICS_CONFIG,
    exchange: 'NSE',
    freshness: { status: 'LIVE', ageSeconds: 3 },
    excludeRawPrices: true,
    marketStatus: 'OPEN',
  }),
);

function setupStatus(
  overrides: Partial<AiSetupStatus> = {},
  settingsOverrides: Partial<AiSetupStatus['settings']> = {},
): AiSetupStatus {
  return {
    settings: { ...defaultAiSettings(), ...settingsOverrides },
    hasKey: true,
    vaultUnlocked: true,
    ...overrides,
  };
}

function createUsageRepository(initial?: Partial<AiUsage>): AiUsageRepository {
  let usage: AiUsage = {
    ...normalizeAiUsage(undefined, Date.now()),
    ...initial,
  };
  return {
    read: vi.fn(() => Promise.resolve(usage)),
    save: vi.fn((next: AiUsage) => {
      usage = next;
      return Promise.resolve();
    }),
  };
}

function createCooldownRepository(initial?: Partial<AiCooldown>): AiCooldownRepository {
  let cooldown: AiCooldown = { ...EMPTY_AI_COOLDOWN, ...initial };
  return {
    read: vi.fn(() => Promise.resolve(cooldown)),
    save: vi.fn((next: AiCooldown) => {
      cooldown = next;
      return Promise.resolve();
    }),
  };
}

function createApi(): AiPanelApi {
  return {
    status: vi.fn(() => Promise.resolve(setupStatus())),
    getKey: vi.fn(() => Promise.resolve({ apiKey: 'test-gemini-key' })),
    setKillSwitch: vi.fn((killSwitch: boolean) =>
      Promise.resolve(setupStatus({}, { enabled: true, killSwitch })),
    ),
  };
}

function createClient(
  stream: GeminiClient['streamGenerateContent'] = async (_request, options) => {
    await options.onResponse?.({ modelId: AI_CONFIG.model.id, attempt: 1, status: 200 });
    await options.onChunk({ text: 'Call OI is higher.' });
    return {};
  },
): GeminiClient {
  return {
    generateContent: vi.fn<GeminiClient['generateContent']>(() => Promise.resolve({})),
    streamGenerateContent: vi.fn<GeminiClient['streamGenerateContent']>(stream),
  };
}

function renderPanel(
  options: {
    status?: AiSetupStatus;
    usage?: Partial<AiUsage>;
    online?: boolean;
    context?: typeof aiContext;
    client?: GeminiClient;
    api?: AiPanelApi;
    cooldownRepository?: AiCooldownRepository;
  } = {},
) {
  return render(
    <AiPanel
      context={options.context ?? aiContext}
      pendingRequest={null}
      onConsumeRequest={vi.fn()}
      setupStatus={options.status ?? setupStatus({}, { enabled: true })}
      setupStatusLoading={false}
      setupStatusError={null}
      api={options.api ?? createApi()}
      usageRepository={createUsageRepository(options.usage)}
      cooldownRepository={options.cooldownRepository ?? createCooldownRepository()}
      client={options.client ?? createClient()}
      online={options.online ?? true}
    />,
  );
}

describe('Step 8.5 AI panel', () => {
  it('shows disabled, missing-key, cap, offline, and stale-data states', async () => {
    const { rerender } = renderPanel({
      status: setupStatus({}, { enabled: false }),
    });
    expect(await screen.findByTestId('ai-disabled-state')).toBeInTheDocument();

    rerender(
      <AiPanel
        context={aiContext}
        pendingRequest={null}
        onConsumeRequest={vi.fn()}
        setupStatus={setupStatus({ hasKey: false }, { enabled: true })}
        setupStatusLoading={false}
        setupStatusError={null}
        api={createApi()}
        usageRepository={createUsageRepository()}
        cooldownRepository={createCooldownRepository()}
        client={createClient()}
        online={true}
      />,
    );
    expect(await screen.findByTestId('ai-no-key-state')).toBeInTheDocument();

    rerender(
      <AiPanel
        context={aiContext}
        pendingRequest={null}
        onConsumeRequest={vi.fn()}
        setupStatus={setupStatus({}, { enabled: true })}
        setupStatusLoading={false}
        setupStatusError={null}
        api={createApi()}
        usageRepository={createUsageRepository({
          requests: AI_CONFIG.limits.perDayRequests,
        })}
        cooldownRepository={createCooldownRepository()}
        client={createClient()}
        online={true}
      />,
    );
    expect(await screen.findByTestId('ai-cap-reached-state')).toHaveTextContent(
      String(AI_CONFIG.limits.perDayRequests),
    );

    const staleContext = AIContextSchema.parse({
      ...aiContext,
      freshness: { status: 'STALE', ageSeconds: 120 },
    });
    rerender(
      <AiPanel
        context={staleContext}
        pendingRequest={null}
        onConsumeRequest={vi.fn()}
        setupStatus={setupStatus({}, { enabled: true })}
        setupStatusLoading={false}
        setupStatusError={null}
        api={createApi()}
        usageRepository={createUsageRepository()}
        cooldownRepository={createCooldownRepository()}
        client={createClient()}
        online={false}
      />,
    );
    expect(await screen.findByTestId('ai-offline-state')).toBeInTheDocument();
    expect(screen.getByTestId('ai-stale-warning')).toHaveTextContent('Data as of');
  });

  it('renders streamed text safely with its data timestamp and disclaimer; supports copy and clear', async () => {
    const user = userEvent.setup();
    const malicious =
      '<img src=x onerror=alert(1)> **Data summary** [external](https://evil.example)';
    const cooldownRepository = createCooldownRepository({
      failures: [Date.now() - 1000],
      level: 2,
    });
    let sentRequest: Parameters<GeminiClient['streamGenerateContent']>[0] | undefined;
    const client = createClient(async (request, options) => {
      sentRequest = request;
      await options.onResponse?.({ modelId: AI_CONFIG.model.id, attempt: 1, status: 200 });
      await options.onChunk({ text: malicious });
      await options.onUsage?.({
        modelId: AI_CONFIG.model.id,
        usage: { totalTokenCount: 23 },
        final: true,
      });
      return {};
    });
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const { container } = renderPanel({ client, cooldownRepository });

    await screen.findByLabelText('Daily AI request usage');
    await user.type(screen.getByLabelText('Ask about this option chain'), 'Summarize the data');
    expect(screen.getByLabelText('Ask about this option chain')).toHaveValue('Summarize the data');
    await user.click(screen.getByRole('button', { name: 'Ask Gemini' }));
    expect(await screen.findByRole('article', { name: 'Gemini answer' })).toBeInTheDocument();
    await waitFor(() => {
      expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('[external](https://evil.example)');
    expect(container.querySelector('strong')).toHaveTextContent('Data summary');
    expect(serializeAIContext(aiContext).length).toBeLessThanOrEqual(
      AI_CONFIG.limits.maxContextChars,
    );
    expect(sentRequest?.generationConfig?.maxOutputTokens).toBe(
      AI_CONFIG.generation.maxOutputTokens,
    );
    await waitFor(() => {
      expect(cooldownRepository.save).toHaveBeenCalledWith(EMPTY_AI_COOLDOWN);
    });
    expect(screen.getByText(/Data as of/)).toBeInTheDocument();
    expect(screen.getByTestId('ai-disclaimer')).toHaveTextContent(AI_CONFIG.disclaimer.text);
    await expectAxePass(container, 'AI panel answer');

    await user.click(screen.getByRole('button', { name: 'Copy answer' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(malicious);
    });
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear chat' }));
    expect(screen.queryByRole('article', { name: 'Gemini answer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Your question' })).not.toBeInTheDocument();
  });

  it('aborts a streaming request when Stop is selected', async () => {
    const user = userEvent.setup();
    let signal: AbortSignal | undefined;
    const client = createClient(
      (_request, options) =>
        new Promise((_resolve, reject) => {
          signal = options.signal;
          void options.onResponse?.({
            modelId: AI_CONFIG.model.id,
            attempt: 1,
            status: 200,
          });
          options.signal?.addEventListener(
            'abort',
            () => {
              reject(new AppError('AI_CANCELLED'));
            },
            { once: true },
          );
        }),
    );
    renderPanel({ client });

    await screen.findByLabelText('Daily AI request usage');
    await user.type(screen.getByLabelText('Ask about this option chain'), 'Explain the chain');
    await user.click(screen.getByRole('button', { name: 'Ask Gemini' }));
    await user.click(await screen.findByRole('button', { name: 'Stop' }));
    expect(signal?.aborted).toBe(true);
    expect(await screen.findByText(/Generation stopped/)).toBeInTheDocument();
  });

  it('shows the Google quota state after a quota response', async () => {
    const user = userEvent.setup();
    const cooldownRepository = createCooldownRepository();
    const client = createClient(async (_request, options) => {
      await options.onResponse?.({ modelId: AI_CONFIG.model.id, attempt: 1, status: 429 });
      throw new AppError('AI_QUOTA_EXCEEDED');
    });
    renderPanel({ client, cooldownRepository });

    await screen.findByLabelText('Daily AI request usage');
    await user.type(screen.getByLabelText('Ask about this option chain'), 'Explain the chain');
    await user.click(screen.getByRole('button', { name: 'Ask Gemini' }));
    expect(await screen.findByTestId('ai-quota-state')).toBeInTheDocument();
    await waitFor(() => {
      expect(cooldownRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ failures: [expect.any(Number)] }),
      );
    });
  });

  it('blocks key access and generation while the kill switch is active', async () => {
    const user = userEvent.setup();
    const api = createApi();
    const client = createClient();
    renderPanel({ api, client });

    await screen.findByLabelText('Daily AI request usage');
    await user.click(screen.getByRole('button', { name: 'Emergency AI kill switch' }));
    expect(await screen.findByTestId('ai-kill-switch-state')).toBeInTheDocument();
    expect(api.setKillSwitch).toHaveBeenCalledWith(true);
    expect(screen.getByLabelText('Ask about this option chain')).toBeDisabled();
    expect(api.getKey).not.toHaveBeenCalled();
    expect(client.streamGenerateContent).not.toHaveBeenCalled();
  });

  it('blocks new requests during a persisted cooldown', async () => {
    const user = userEvent.setup();
    const api = createApi();
    const cooldownRepository = createCooldownRepository({
      failures: [],
      until: Date.now() + 60_000,
      level: 1,
    });
    const client = createClient();
    renderPanel({ api, client, cooldownRepository });

    expect(await screen.findByTestId('ai-cooldown-state')).toBeInTheDocument();
    expect(screen.getByLabelText('Ask about this option chain')).toBeDisabled();
    expect(api.getKey).not.toHaveBeenCalled();
    expect(client.streamGenerateContent).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Emergency AI kill switch' }));
    expect(api.getKey).not.toHaveBeenCalled();
  });

  it('locks duplicate submissions while key preflight is pending', async () => {
    const user = userEvent.setup();
    const api = createApi();
    let resolveKey: ((result: { apiKey: string }) => void) | undefined;
    const keyPromise = new Promise<{ apiKey: string }>((resolve) => {
      resolveKey = resolve;
    });
    vi.mocked(api.getKey).mockImplementation(() => keyPromise);
    renderPanel({ api });

    await screen.findByLabelText('Daily AI request usage');
    await user.type(screen.getByLabelText('Ask about this option chain'), 'Explain the chain');
    const form = screen.getByLabelText('Ask about this option chain').closest('form');
    if (form === null) throw new Error('AI question form is missing.');
    fireEvent.submit(form);
    fireEvent.submit(form);

    await waitFor(() => {
      expect(api.getKey).toHaveBeenCalledTimes(1);
    });
    resolveKey?.({ apiKey: 'test-gemini-key' });
    expect(await screen.findByRole('article', { name: 'Gemini answer' })).toBeInTheDocument();
  });

  it('aborts an active stream immediately when the kill switch is enabled', async () => {
    const user = userEvent.setup();
    const api = createApi();
    let signal: AbortSignal | undefined;
    const client = createClient(
      (_request, options) =>
        new Promise((_resolve, reject) => {
          signal = options.signal;
          void options.onResponse?.({
            modelId: AI_CONFIG.model.id,
            attempt: 1,
            status: 200,
          });
          options.signal?.addEventListener(
            'abort',
            () => {
              reject(new AppError('AI_CANCELLED'));
            },
            { once: true },
          );
        }),
    );
    renderPanel({ api, client });

    await screen.findByLabelText('Daily AI request usage');
    await user.type(screen.getByLabelText('Ask about this option chain'), 'Explain the chain');
    await user.click(screen.getByRole('button', { name: 'Ask Gemini' }));
    await screen.findByRole('button', { name: 'Stop' });
    await user.click(screen.getByRole('button', { name: 'Emergency AI kill switch' }));

    expect(signal?.aborted).toBe(true);
    expect(await screen.findByTestId('ai-kill-switch-state')).toBeInTheDocument();
    expect(client.streamGenerateContent).toHaveBeenCalledTimes(1);
  });
});
