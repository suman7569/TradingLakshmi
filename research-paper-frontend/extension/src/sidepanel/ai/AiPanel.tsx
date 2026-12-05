import { AppError, createLogger, type AiSetupStatus } from '@ocl/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AI_CONFIG } from '../../config/aiConfig';
import { chromeStorageAreas, createTypedStorage } from '../../core/storage/chromeStorage';
import { GUARD_CONFIG } from '../../core/ai/guardConfig';
import {
  assembleAiRequest,
  OUTPUT_WARNING_TEXT,
  streamGuardedAnswer,
  type MetricId,
} from '../../core/ai/promptTemplates';
import {
  countsTowardAiCooldown,
  createAiCooldownRepository,
  isAiCooldownActive,
  recordAiFailure,
  resetAiCooldown,
  type AiCooldown,
  type AiCooldownRepository,
} from '../../core/ai/cooldown';
import {
  checkAiUsageLimit,
  createAiUsageRepository,
  estimateAiRequestTokens,
  isAiRequestDebounced,
  recordAiUsage,
  type AiUsage,
  type AiUsageLimit,
  type AiUsageRepository,
} from '../../core/ai/usage';
import type { AIContext } from '../../core/ai/aiContext';
import {
  createGeminiClient,
  type GeminiClient,
  type GeminiGenerateContentRequest,
} from '../../core/ai/geminiClient';
import { SafeMarkdown } from './SafeMarkdown';
import type { AiPanelApi } from './aiPanelApi';

export type AiExplainRequest =
  | { template: 'explain-chain'; context: AIContext }
  | { template: 'explain-metric'; context: AIContext; metric: MetricId };

export type PendingAiExplainRequest = AiExplainRequest & { id: string };

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  dataAsOf?: string;
  modelId?: string;
  warning?: boolean;
  cancelled?: boolean;
  finishReason?: string;
  error?: boolean;
}

interface AiPanelProps {
  context: AIContext | null;
  pendingRequest: PendingAiExplainRequest | null;
  onConsumeRequest: (id: string) => void;
  setupStatus: AiSetupStatus | null;
  setupStatusLoading: boolean;
  setupStatusError: string | null;
  api: AiPanelApi;
  usageRepository?: AiUsageRepository;
  cooldownRepository?: AiCooldownRepository;
  client?: GeminiClient;
  online?: boolean;
  onOpenSettings?: () => void;
  onSetupStatus?: (status: AiSetupStatus) => void;
}

function usageLimitMessage(limit: AiUsageLimit): string {
  switch (limit) {
    case 'daily-requests':
      return `The configured daily AI request limit (${String(AI_CONFIG.limits.perDayRequests)}) has been reached.`;
    case 'per-minute':
      return `The configured per-minute AI request limit (${String(AI_CONFIG.limits.perMinuteRequests)}) has been reached. Try again shortly.`;
    case 'daily-tokens':
      return `The configured daily AI token limit (${AI_CONFIG.limits.perDayTokens.toLocaleString('en-IN')}) has been reached.`;
  }
}

function timestamp(value: string): string {
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function newId(): string {
  return crypto.randomUUID();
}

export function AiPanel({
  context,
  pendingRequest,
  onConsumeRequest,
  setupStatus,
  setupStatusLoading,
  setupStatusError,
  api,
  usageRepository: usageRepositoryProp,
  cooldownRepository: cooldownRepositoryProp,
  client: clientProp,
  online: onlineProp,
  onOpenSettings,
  onSetupStatus,
}: AiPanelProps): React.JSX.Element {
  const logger = useMemo(() => createLogger({ scope: 'sidepanel:ai' }), []);
  const usageRepository = useMemo(
    () =>
      usageRepositoryProp ??
      createAiUsageRepository(createTypedStorage(chromeStorageAreas(), logger)),
    [logger, usageRepositoryProp],
  );
  const cooldownRepository = useMemo(
    () =>
      cooldownRepositoryProp ??
      createAiCooldownRepository(createTypedStorage(chromeStorageAreas(), logger)),
    [cooldownRepositoryProp, logger],
  );
  const client = useMemo(
    () =>
      clientProp ??
      createGeminiClient({
        logger,
      }),
    [clientProp, logger],
  );
  const [usage, setUsage] = useState<AiUsage | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState<AiCooldown | null>(null);
  const [cooldownError, setCooldownError] = useState<string | null>(null);
  const [killSwitchEnabled, setKillSwitchEnabled] = useState(
    () => setupStatus?.settings.killSwitch ?? false,
  );
  const [killSwitchBusy, setKillSwitchBusy] = useState(false);
  const [killSwitchError, setKillSwitchError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [quotaReached, setQuotaReached] = useState(false);
  const [localLimit, setLocalLimit] = useState<AiUsageLimit | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [online, setOnline] = useState(
    () => onlineProp ?? (typeof navigator === 'undefined' || navigator.onLine),
  );
  const activeController = useRef<AbortController | null>(null);
  const handledRequestId = useRef<string | null>(null);
  const busyRef = useRef(false);
  const lastSubmitAt = useRef<number | null>(null);
  const killSwitchRef = useRef<boolean>(setupStatus?.settings.killSwitch ?? false);
  const isKillSwitchEnabled = useCallback(() => killSwitchRef.current, []);

  useEffect(() => {
    let active = true;
    void usageRepository.read().then(
      (next) => {
        if (active) setUsage(next);
      },
      (error: unknown) => {
        if (active) setUsageError(AppError.from(error).userMessage);
      },
    );
    return () => {
      active = false;
    };
  }, [usageRepository]);

  useEffect(() => {
    let active = true;
    void cooldownRepository.read().then(
      (next) => {
        if (active) setCooldown(next);
      },
      (error: unknown) => {
        if (active) setCooldownError(AppError.from(error).userMessage);
      },
    );
    return () => {
      active = false;
    };
  }, [cooldownRepository]);

  useEffect(() => {
    const enabled = setupStatus?.settings.killSwitch ?? false;
    killSwitchRef.current = enabled;
    setKillSwitchEnabled(enabled);
  }, [setupStatus?.settings.killSwitch]);

  useEffect(() => {
    if (cooldown === null || cooldown.until === 0) return;
    const delay = cooldown.until - Date.now();
    if (delay <= 0) {
      setCooldown((current) => (current === null ? null : { ...current, until: 0 }));
      return;
    }
    const timer = window.setTimeout(() => {
      setCooldown((current) => (current === null ? null : { ...current, until: 0 }));
    }, delay);
    return () => {
      window.clearTimeout(timer);
    };
  }, [cooldown]);

  useEffect(() => {
    if (onlineProp !== undefined) {
      setOnline(onlineProp);
      return;
    }
    const update = (): void => {
      setOnline(navigator.onLine);
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, [onlineProp]);

  useEffect(
    () => () => {
      activeController.current?.abort();
    },
    [],
  );

  const setupReady =
    setupStatus !== null &&
    setupStatus.settings.enabled &&
    !killSwitchEnabled &&
    setupStatus.hasKey &&
    setupStatus.vaultUnlocked;
  const usageLimit = localLimit ?? (usage === null ? null : checkAiUsageLimit(usage, 0));
  const cooldownActive = cooldown !== null && isAiCooldownActive(cooldown, Date.now());
  const cooldownRemainingSeconds = cooldownActive
    ? Math.ceil((cooldown.until - Date.now()) / 1000)
    : 0;
  const staleContext =
    context !== null &&
    (context.freshness.status === 'STALE' || context.freshness.status === 'DELAYED');

  const sendRequest = useCallback(
    async (
      input: {
        template: AiExplainRequest['template'] | 'qa';
        context: AIContext;
        question?: string;
        metric?: MetricId;
      },
      displayText: string,
    ): Promise<void> => {
      if (busyRef.current) return;
      const submittedAt = Date.now();
      if (isAiRequestDebounced(lastSubmitAt.current, submittedAt)) {
        setRequestError('Please wait a moment before asking again.');
        return;
      }
      lastSubmitAt.current = submittedAt;
      busyRef.current = true;
      setBusy(true);
      const releaseBusy = (): void => {
        busyRef.current = false;
        setBusy(false);
      };
      if (!online) {
        setRequestError('You are offline. Reconnect before asking Gemini.');
        releaseBusy();
        return;
      }
      if (setupStatus === null || !setupReady || isKillSwitchEnabled()) {
        releaseBusy();
        return;
      }
      if (usage === null || usageError !== null) {
        releaseBusy();
        return;
      }

      setRequestError(null);
      setQuotaReached(false);
      setLocalLimit(null);

      let currentCooldown: AiCooldown;
      try {
        currentCooldown = await cooldownRepository.read();
        setCooldown(currentCooldown);
      } catch (error: unknown) {
        setCooldownError(AppError.from(error).userMessage);
        releaseBusy();
        return;
      }
      if (isKillSwitchEnabled()) {
        releaseBusy();
        return;
      }
      if (isAiCooldownActive(currentCooldown, Date.now())) {
        setRequestError(
          `AI requests are paused after repeated failures. Try again in ${String(
            Math.ceil((currentCooldown.until - Date.now()) / 1000),
          )} seconds.`,
        );
        releaseBusy();
        return;
      }

      const history = messages
        .filter((message) => message.text.length > 0 && !message.error)
        .map((message) => ({
          role: message.role === 'assistant' ? ('model' as const) : ('user' as const),
          text: message.text,
        }));
      let request: GeminiGenerateContentRequest;
      try {
        request = await assembleAiRequest({
          template: input.template,
          context: input.context,
          ...(input.question === undefined ? {} : { question: input.question }),
          ...(input.metric === undefined ? {} : { metric: input.metric }),
          ...(input.template === 'qa' ? { history } : {}),
        });
      } catch (error: unknown) {
        setRequestError(AppError.from(error).userMessage);
        releaseBusy();
        return;
      }
      request = {
        ...request,
        generationConfig: {
          temperature: AI_CONFIG.generation.temperature,
          maxOutputTokens: AI_CONFIG.generation.maxOutputTokens,
        },
      };
      if (isKillSwitchEnabled()) {
        releaseBusy();
        return;
      }
      let currentUsage: AiUsage;
      let estimatedTokens: number;
      try {
        currentUsage = await usageRepository.read();
        estimatedTokens = estimateAiRequestTokens(request);
      } catch (error: unknown) {
        setUsageError(AppError.from(error).userMessage);
        releaseBusy();
        return;
      }
      setUsage(currentUsage);
      const limit = checkAiUsageLimit(currentUsage, estimatedTokens);
      if (limit !== null) {
        setLocalLimit(limit);
        releaseBusy();
        return;
      }
      if (isKillSwitchEnabled()) {
        releaseBusy();
        return;
      }

      let apiKey: string;
      try {
        ({ apiKey } = await api.getKey());
      } catch (error: unknown) {
        const appError = AppError.from(error);
        setRequestError(appError.userMessage);
        releaseBusy();
        return;
      }
      if (isKillSwitchEnabled()) {
        releaseBusy();
        return;
      }

      const userMessageId = newId();
      const answerMessageId = newId();
      const controller = new AbortController();
      activeController.current = controller;
      setMessages((current) => [
        ...current,
        { id: userMessageId, role: 'user', text: displayText },
        {
          id: answerMessageId,
          role: 'assistant',
          text: '',
          dataAsOf: input.context.dataAsOf,
          modelId: setupStatus.settings.modelId,
        },
      ]);

      const requestTracker = { reachedGoogle: false, totalTokens: undefined as number | undefined };
      let requestSucceeded = false;
      let cooldownFailureCode: string | null = null;
      const updateAnswer = (update: (message: ChatMessage) => ChatMessage): void => {
        setMessages((current) =>
          current.map((message) => (message.id === answerMessageId ? update(message) : message)),
        );
      };
      try {
        const result = await streamGuardedAnswer(
          client,
          request,
          {
            apiKey,
            modelId: setupStatus.settings.modelId,
            signal: controller.signal,
            onResponse: () => {
              requestTracker.reachedGoogle = true;
            },
            onUsage: (event) => {
              if (event.usage.totalTokenCount !== undefined)
                requestTracker.totalTokens = event.usage.totalTokenCount;
            },
          },
          AI_CONFIG.guard.mode,
          GUARD_CONFIG,
          (chunk) => {
            if (isKillSwitchEnabled()) {
              controller.abort();
              return;
            }
            updateAnswer((message) => ({
              ...message,
              text: message.text + chunk.text,
              ...(chunk.finishReason === undefined ? {} : { finishReason: chunk.finishReason }),
            }));
          },
        );
        updateAnswer((message) => ({
          ...message,
          text: result.text,
          warning: result.warning,
        }));
        requestSucceeded = true;
      } catch (error: unknown) {
        const appError = AppError.from(error);
        if (appError.code === 'AI_QUOTA_EXCEEDED') setQuotaReached(true);
        if (countsTowardAiCooldown(appError.code)) cooldownFailureCode = appError.code;
        if (appError.code === 'AI_CANCELLED') {
          updateAnswer((message) => ({ ...message, cancelled: true }));
        } else {
          setRequestError(appError.userMessage);
          updateAnswer((message) => ({ ...message, error: true }));
        }
      } finally {
        if (requestTracker.reachedGoogle) {
          try {
            const nextUsage = recordAiUsage(
              await usageRepository.read(),
              Date.now(),
              estimatedTokens,
              requestTracker.totalTokens,
            );
            await usageRepository.save(nextUsage);
            setUsage(nextUsage);
          } catch (error: unknown) {
            setUsageError(AppError.from(error).userMessage);
          }
        }
        try {
          if (cooldownFailureCode !== null) {
            const nextCooldown = recordAiFailure(await cooldownRepository.read(), Date.now());
            await cooldownRepository.save(nextCooldown);
            setCooldown(nextCooldown);
          } else if (requestSucceeded) {
            const nextCooldown = resetAiCooldown();
            await cooldownRepository.save(nextCooldown);
            setCooldown(nextCooldown);
          }
        } catch (error: unknown) {
          setCooldownError(AppError.from(error).userMessage);
        }
        activeController.current = null;
        busyRef.current = false;
        setBusy(false);
      }
    },
    [
      api,
      client,
      cooldownRepository,
      isKillSwitchEnabled,
      messages,
      online,
      setupReady,
      setupStatus,
      usage,
      usageError,
      usageRepository,
    ],
  );

  useEffect(() => {
    if (
      pendingRequest === null ||
      setupStatusLoading ||
      (usage === null && usageError === null) ||
      handledRequestId.current === pendingRequest.id
    )
      return;
    handledRequestId.current = pendingRequest.id;
    onConsumeRequest(pendingRequest.id);
    const displayText =
      pendingRequest.template === 'explain-chain'
        ? 'Explain this option chain'
        : `Explain ${pendingRequest.metric.replaceAll('_', ' ').toLowerCase()}`;
    void sendRequest(pendingRequest, displayText);
  }, [onConsumeRequest, pendingRequest, sendRequest, setupStatusLoading, usage, usageError]);

  const submitQuestion = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = question.trim();
    if (trimmed.length === 0 || context === null) return;
    void sendRequest({ template: 'qa', context, question: trimmed }, trimmed);
    setQuestion('');
  };

  const stop = (): void => {
    activeController.current?.abort();
  };

  const toggleKillSwitch = async (): Promise<void> => {
    if (setupStatus === null || killSwitchBusy) return;
    const previous = killSwitchRef.current;
    const enabled = !previous;
    killSwitchRef.current = enabled;
    setKillSwitchEnabled(enabled);
    setKillSwitchBusy(true);
    setKillSwitchError(null);
    if (enabled) activeController.current?.abort();
    try {
      const nextStatus = await api.setKillSwitch(enabled);
      killSwitchRef.current = nextStatus.settings.killSwitch;
      setKillSwitchEnabled(nextStatus.settings.killSwitch);
      onSetupStatus?.(nextStatus);
    } catch (error: unknown) {
      killSwitchRef.current = previous;
      setKillSwitchEnabled(previous);
      setKillSwitchError(AppError.from(error).userMessage);
    } finally {
      setKillSwitchBusy(false);
    }
  };

  const clearChat = (): void => {
    if (busy) return;
    setMessages([]);
    setRequestError(null);
    setQuotaReached(false);
    setLocalLimit(null);
    setCopyError(null);
  };

  const copyAnswer = async (message: ChatMessage): Promise<void> => {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopiedMessageId(message.id);
      setCopyError(null);
    } catch (error: unknown) {
      setCopyError(AppError.from(error).userMessage);
    }
  };

  const canSend =
    setupReady &&
    online &&
    !cooldownActive &&
    context !== null &&
    usage !== null &&
    usageError === null &&
    usageLimit === null &&
    !busy;

  return (
    <section className="ai-panel" aria-labelledby="ai-panel-title">
      <header className="ai-panel-header">
        <div>
          <h2 id="ai-panel-title">AI explanations</h2>
          <p className="muted">Explanations use the selected chain data and your Gemini key.</p>
        </div>
        <button type="button" className="button" onClick={clearChat} disabled={busy}>
          Clear chat
        </button>
      </header>
      <div className="ai-kill-switch">
        <button
          type="button"
          className="button"
          aria-pressed={killSwitchEnabled}
          disabled={setupStatus === null || setupStatusLoading || killSwitchBusy}
          onClick={() => {
            void toggleKillSwitch();
          }}
        >
          {killSwitchEnabled ? 'Disable emergency AI kill switch' : 'Emergency AI kill switch'}
        </button>
        {killSwitchEnabled ? (
          <p role="status" data-testid="ai-kill-switch-state">
            AI is stopped until the emergency kill switch is turned off.
          </p>
        ) : null}
      </div>
      {killSwitchError !== null ? (
        <p role="alert" className="ai-state-error" data-testid="ai-kill-switch-error">
          Could not update the AI kill switch: {killSwitchError}
        </p>
      ) : null}

      {setupStatusLoading ? <p role="status">Checking AI setup…</p> : null}
      {setupStatusError !== null ? (
        <p role="alert" className="ai-state-error">
          Could not load AI setup: {setupStatusError}
        </p>
      ) : null}
      {cooldownError !== null ? (
        <p role="alert" className="ai-state-error" data-testid="ai-cooldown-error">
          AI cooldown state could not be read or saved: {cooldownError}
        </p>
      ) : null}
      {cooldownActive ? (
        <p role="status" data-testid="ai-cooldown-state">
          AI requests are paused after repeated failures. Try again in {cooldownRemainingSeconds}{' '}
          seconds.
        </p>
      ) : null}
      {!setupStatusLoading && setupStatus !== null && !setupStatus.settings.enabled ? (
        <p role="status" data-testid="ai-disabled-state">
          AI explanations are off. Enable them in Settings &gt; AI.
        </p>
      ) : null}
      {!setupStatusLoading &&
      setupStatus !== null &&
      setupStatus.settings.enabled &&
      !setupStatus.hasKey ? (
        <p role="status" data-testid="ai-no-key-state">
          No Gemini key is saved. Set one up in Settings &gt; AI.
        </p>
      ) : null}
      {!setupStatusLoading &&
      setupStatus !== null &&
      setupStatus.hasKey &&
      !setupStatus.vaultUnlocked ? (
        <p role="status" data-testid="ai-vault-locked-state">
          Unlock your vault before using Gemini.
        </p>
      ) : null}
      {!online ? (
        <p role="status" data-testid="ai-offline-state">
          You are offline. Reconnect before asking Gemini.
        </p>
      ) : null}
      {staleContext ? (
        <p role="status" className="ai-stale-warning" data-testid="ai-stale-warning">
          The selected market data is {context.freshness.status.toLowerCase()}. Data as of{' '}
          {timestamp(context.dataAsOf)}.
        </p>
      ) : null}
      {usageError !== null ? (
        <p role="alert" className="ai-state-error" data-testid="ai-usage-error">
          Usage could not be read or saved: {usageError}
        </p>
      ) : null}
      {usage === null && usageError === null ? <p role="status">Loading AI usage…</p> : null}
      {usage !== null ? (
        <div className="ai-usage" aria-label="AI usage today">
          <label>
            Requests: {usage.requests} / {AI_CONFIG.limits.perDayRequests}
            <progress
              aria-label="Daily AI request usage"
              max={AI_CONFIG.limits.perDayRequests}
              value={Math.min(usage.requests, AI_CONFIG.limits.perDayRequests)}
            />
          </label>
          <label>
            Tokens: {usage.tokensActual.toLocaleString('en-IN')} actual + ~
            {usage.tokensEstimated.toLocaleString('en-IN')} estimated /{' '}
            {AI_CONFIG.limits.perDayTokens.toLocaleString('en-IN')}
            <progress
              aria-label="Daily AI token usage"
              max={AI_CONFIG.limits.perDayTokens}
              value={Math.min(
                usage.tokensActual + usage.tokensEstimated,
                AI_CONFIG.limits.perDayTokens,
              )}
            />
          </label>
        </div>
      ) : null}
      {usageLimit !== null ? (
        <p role="status" data-testid="ai-cap-reached-state">
          {usageLimitMessage(usageLimit)}
        </p>
      ) : null}
      {quotaReached ? (
        <p role="alert" data-testid="ai-quota-state">
          Google says this key has reached its usage limit. Try again later or check your Google AI
          Studio limits.
        </p>
      ) : null}
      {requestError !== null ? (
        <p role="alert" className="ai-state-error">
          {requestError}
        </p>
      ) : null}

      <div className="ai-chat" aria-live="polite">
        {messages.map((message) => (
          <article
            key={message.id}
            className={`ai-message ai-message-${message.role}`}
            aria-label={message.role === 'assistant' ? 'Gemini answer' : 'Your question'}
          >
            {message.role === 'user' ? (
              <p>{message.text}</p>
            ) : (
              <>
                {message.dataAsOf === undefined ? null : (
                  <p className="ai-data-asof">Data as of {timestamp(message.dataAsOf)}</p>
                )}
                {message.warning ? (
                  <p role="alert" className="ai-answer-warning">
                    {OUTPUT_WARNING_TEXT}
                  </p>
                ) : null}
                <SafeMarkdown text={message.text} />
                {message.finishReason === 'MAX_TOKENS' ? (
                  <p className="muted">Answer cut short; raise the output limit in Settings.</p>
                ) : null}
                {message.cancelled ? (
                  <p className="muted">Generation stopped; partial answer shown.</p>
                ) : null}
                {message.error ? <p className="muted">The answer could not be completed.</p> : null}
                <footer className="ai-disclaimer" data-testid="ai-disclaimer">
                  <p>{AI_CONFIG.disclaimer.text}</p>
                  <p>
                    AI-generated by Google Gemini (model {message.modelId ?? 'unknown'}) using your
                    API key. May be wrong.
                  </p>
                  <small>Disclaimer version: {AI_CONFIG.disclaimer.textVersion}</small>
                </footer>
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    void copyAnswer(message);
                  }}
                  disabled={message.text.length === 0}
                >
                  {copiedMessageId === message.id ? 'Copied' : 'Copy answer'}
                </button>
              </>
            )}
          </article>
        ))}
      </div>
      {copyError !== null ? <p role="alert">{copyError}</p> : null}

      <form className="ai-question-form" onSubmit={submitQuestion}>
        <label htmlFor="ai-question">Ask about this option chain</label>
        <textarea
          id="ai-question"
          value={question}
          maxLength={AI_CONFIG.limits.maxQuestionChars}
          onChange={(event) => {
            setQuestion(event.currentTarget.value);
          }}
          disabled={!canSend}
          rows={3}
        />
        <div className="ai-form-actions">
          <button
            type="submit"
            className="button button-primary"
            disabled={!canSend || question.trim().length === 0}
          >
            Ask Gemini
          </button>
          {busy ? (
            <button type="button" className="button" onClick={stop}>
              Stop
            </button>
          ) : null}
          {!setupReady && !setupStatusLoading ? (
            <button type="button" className="button" onClick={onOpenSettings}>
              Open AI settings
            </button>
          ) : null}
        </div>
      </form>
    </section>
  );
}
