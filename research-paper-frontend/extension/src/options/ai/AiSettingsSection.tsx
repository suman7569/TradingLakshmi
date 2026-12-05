import { useCallback, useEffect, useState } from 'react';
import type { AiUsage, AiUsageRepository } from '../../core/ai/usage';
import { AI_CONFIG } from '../../config/aiConfig';
import type { AiSetupStatus, AiTier } from '@ocl/shared';
import type { AiSettingsApi } from './aiSettingsApi';

export function AiSettingsSection({
  api,
  usageRepository,
}: {
  api: AiSettingsApi;
  usageRepository: AiUsageRepository;
}): React.JSX.Element {
  const [status, setStatus] = useState<AiSetupStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<AiUsage | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [modelId, setModelId] = useState(AI_CONFIG.model.id);
  const [tier, setTier] = useState<AiTier>('NOT_SURE');
  const [consent, setConsent] = useState(false);
  const [tested, setTested] = useState<{ apiKey: string; modelId: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const current = await api.status();
      setStatus(current);
      setModelId(current.settings.modelId);
      setTier(current.settings.tier);
      setConsent(
        current.settings.enabled &&
          current.settings.freeTierWarningVersion === AI_CONFIG.freeTierWarning.textVersion &&
          current.settings.freeTierWarningAckAt !== null,
      );
    } catch (loadError: unknown) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Could not load AI setup from the local extension.',
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const refreshUsage = useCallback(async (): Promise<void> => {
    try {
      setUsage(await usageRepository.read());
      setUsageError(null);
    } catch (loadError: unknown) {
      setUsageError(
        loadError instanceof Error ? loadError.message : 'Could not load local AI usage.',
      );
    }
  }, [usageRepository]);

  useEffect(() => {
    void refreshUsage();
    const handleFocus = (): void => {
      void refreshUsage();
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
    };
  }, [refreshUsage]);

  const onTestKey = async (): Promise<void> => {
    setBusy(true);
    setNotice(null);
    setError(null);
    setTested(null);
    try {
      await api.testKey(apiKey.trim(), modelId.trim());
      setTested({ apiKey: apiKey.trim(), modelId: modelId.trim() });
      setNotice('Key and model are valid. No generation request or market context was sent.');
    } catch (testError: unknown) {
      setError(
        testError instanceof Error ? testError.message : 'Google could not validate this key.',
      );
    } finally {
      setBusy(false);
    }
  };

  const onEnable = async (): Promise<void> => {
    if (!consent || tested?.apiKey !== apiKey.trim() || tested.modelId !== modelId.trim()) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const updated = await api.enable({
        apiKey: apiKey.trim(),
        modelId: modelId.trim(),
        tier,
        freeTierWarningVersion: AI_CONFIG.freeTierWarning.textVersion,
        consentConfirmed: true,
      });
      setStatus(updated);
      setApiKey('');
      setTested(null);
      setConsent(true);
      setNotice('AI setup saved. The key is encrypted in this browser vault.');
    } catch (saveError: unknown) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Could not save AI setup to the local vault.',
      );
    } finally {
      setBusy(false);
    }
  };

  const onDisable = async (): Promise<void> => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const updated = await api.disable();
      setStatus(updated);
      setConsent(false);
      setNotice('AI explanations are off. The encrypted key remains in the vault.');
    } catch (disableError: unknown) {
      setError(
        disableError instanceof Error
          ? disableError.message
          : 'Could not turn off AI explanations.',
      );
    } finally {
      setBusy(false);
    }
  };

  const onSetKillSwitch = async (enabled: boolean): Promise<void> => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      setStatus(await api.setKillSwitch(enabled));
      setNotice(
        enabled ? 'AI kill switch is on. No AI requests can be sent.' : 'AI kill switch is off.',
      );
    } catch (switchError: unknown) {
      setError(
        switchError instanceof Error ? switchError.message : 'Could not update the AI kill switch.',
      );
    } finally {
      setBusy(false);
    }
  };

  const onRemoveKey = async (): Promise<void> => {
    if (!window.confirm('Remove the Gemini API key from the local vault and turn AI off?')) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const updated = await api.removeKey();
      setStatus(updated);
      setApiKey('');
      setTested(null);
      setConsent(false);
      setNotice('Gemini API key removed from the local vault.');
    } catch (removeError: unknown) {
      setError(
        removeError instanceof Error ? removeError.message : 'Could not remove the Gemini API key.',
      );
    } finally {
      setBusy(false);
    }
  };

  const validModelId = new RegExp(AI_CONFIG.model.idPattern).test(modelId.trim());
  const keyTestMatches = tested?.apiKey === apiKey.trim() && tested.modelId === modelId.trim();
  const canTest = consent && apiKey.trim().length > 0 && validModelId && !busy && !loading;
  const canEnable =
    keyTestMatches && consent && status?.vaultUnlocked === true && !busy && !loading;

  return (
    <section className="card" aria-labelledby="ai-settings-title">
      <h2 id="ai-settings-title">AI Explanations (optional, OFF by default)</h2>
      <p>
        Explanations will use Google's Gemini API with your own key. This setup screen sends no
        market context; Test key sends only a model-access request to Google.
      </p>
      <p className="muted">
        Google's Gemini API terms (effective {AI_CONFIG.freeTierWarning.termsEffectiveOn}, checked{' '}
        {AI_CONFIG.freeTierWarning.checkedOn}) say unpaid Gemini API usage may be used to provide,
        improve, and develop Google products, services, and machine-learning technologies. Human
        reviewers may read, annotate, and process prompts and responses. Do not send sensitive,
        confidential, or personal information on the unpaid tier.
      </p>
      <p className="muted">
        Google treats Gemini API usage as paid only when the Cloud project has active billing.
        Paid-service terms say prompts and responses are not used to improve products, but may be
        logged temporarily for safety, security, and legal requirements. Google also states that
        paid-service data terms apply to free quota in the EEA, Switzerland, and the UK.
      </p>
      <p>
        <a href={AI_CONFIG.freeTierWarning.termsUrl} target="_blank" rel="noopener noreferrer">
          Read Google's Gemini API terms
        </a>
      </p>

      <details open>
        <summary>What context may be sent with a future explanation?</summary>
        <p>
          The AI context follows <code>ai-context.v1</code>. It contains only the fields listed
          below; this setup screen and Test key do not send this context.
        </p>
        <ul>
          <li>
            <code>schemaVersion</code>, <code>underlying.symbol</code>,{' '}
            <code>underlying.exchange</code>, <code>expiry</code>, <code>daysToExpiry</code>,{' '}
            <code>dataAsOf</code>, <code>marketStatus</code>.
          </li>
          <li>
            <code>spot</code>; <code>freshness.status</code> and <code>freshness.ageSeconds</code>.
          </li>
          <li>
            <code>pcr.oi</code>, <code>pcr.volume</code>, <code>pcr.scope</code>;{' '}
            <code>maxPain.strike</code> and <code>maxPain.scope</code>.
          </li>
          <li>
            <code>supportResistance.support</code> and <code>.resistance</code> levels with{' '}
            <code>strike</code>, <code>oi</code>, and <code>oiChangeSinceBaseline</code>.
          </li>
          <li>
            <code>buildUp.strikesConsidered</code> and <code>buildUp.CE/PE</code> counts for{' '}
            <code>longBuildUp</code>, <code>shortBuildUp</code>, <code>shortCovering</code>,{' '}
            <code>longUnwinding</code>, and <code>neutral</code>.
          </li>
          <li>
            <code>stance.label</code>, <code>stance.rulesetVersion</code>, and{' '}
            <code>stance.inputs</code> (<code>rule</code>, <code>value</code>,{' '}
            <code>direction</code>).
          </li>
          <li>
            Optional <code>recentChanges</code>: <code>windowMinutes</code>, <code>fromAsOf</code>,{' '}
            <code>toAsOf</code>, and the defined <code>deltas</code> (including up to five{' '}
            <code>largestOiChanges</code>).
          </li>
          <li>
            <code>missing</code> lists unavailable values. No account identity, Kite login data, API
            key, or journal data is part of this schema.
          </li>
        </ul>
      </details>

      <label>
        Key's billing tier
        <select
          className="select"
          value={tier}
          disabled={loading || busy}
          onChange={(event) => {
            setTier(event.currentTarget.value as AiTier);
          }}
        >
          <option value="FREE">Free / unpaid quota</option>
          <option value="PAID">Paid (Cloud project with active billing)</option>
          <option value="NOT_SURE">Not sure (treated as unpaid)</option>
        </select>
      </label>

      <label>
        <input
          type="checkbox"
          checked={consent}
          disabled={loading || busy || status?.settings.enabled}
          onChange={(event) => {
            setConsent(event.currentTarget.checked);
            setTested(null);
            setNotice(null);
            setError(null);
          }}
        />{' '}
        I understand this data-use warning and want to enable AI explanations.
      </label>

      <label>
        Gemini API key
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={apiKey}
          disabled={loading || busy}
          onChange={(event) => {
            setApiKey(event.currentTarget.value);
            setTested(null);
            setNotice(null);
            setError(null);
          }}
          aria-describedby="ai-key-storage-note"
        />
      </label>
      <p id="ai-key-storage-note" className="muted">
        The key is sent directly to Google in the x-goog-api-key request header for key testing and
        enabled AI requests. When saved, it is encrypted in your local vault. It is never sent to
        this tool's backend.
      </p>
      {status?.hasKey === true ? (
        <p className="muted">
          Saved key ending in{' '}
          {status.settings.keyLast4 === null ? 'unavailable' : `...${status.settings.keyLast4}`}.
        </p>
      ) : null}

      <label>
        Gemini model ID
        <input
          className="input"
          type="text"
          value={modelId}
          pattern={AI_CONFIG.model.idPattern}
          disabled={loading || busy}
          onChange={(event) => {
            setModelId(event.currentTarget.value);
            setTested(null);
            setNotice(null);
            setError(null);
          }}
        />
      </label>
      <p className="muted">
        Default from the versioned config; editable. Availability is checked against Google when you
        test the key.
      </p>

      {status?.vaultUnlocked === false ? (
        <p className="muted" role="status">
          Unlock or set up the extension vault in the side panel before saving a key.
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => void refreshStatus()}
          >
            Refresh vault status
          </button>
        </p>
      ) : null}
      {loading ? <p role="status">Loading AI setup...</p> : null}
      {notice === null ? null : (
        <p className="toast" role="status">
          {notice}
        </p>
      )}
      {error === null ? null : (
        <p className="toast" role="alert">
          {error}
        </p>
      )}
      {usageError === null ? null : (
        <p className="toast" role="alert">
          {usageError}
        </p>
      )}
      <section aria-label="AI usage today">
        <h3>AI usage today</h3>
        {usage === null ? (
          <p role="status">Loading local AI usage…</p>
        ) : (
          <>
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
          </>
        )}
        <p className="muted">
          Usage counters are stored locally and reset at midnight in{' '}
          {AI_CONFIG.limits.dayBoundary.timeZone}.
        </p>
      </section>
      <p className="muted">
        Test key will ask Chrome for optional permission to connect to Google.
      </p>
      <div className="actions">
        <button
          type="button"
          className="button"
          disabled={!canTest}
          onClick={() => void onTestKey()}
        >
          {busy ? 'Please wait...' : 'Test key'}
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={!canEnable}
          onClick={() => void onEnable()}
        >
          Enable AI and save key
        </button>
        {status?.settings.enabled === true ? (
          <button type="button" className="button" disabled={busy} onClick={() => void onDisable()}>
            Turn AI off
          </button>
        ) : null}
        {status?.settings.enabled === true ? (
          <label>
            <input
              type="checkbox"
              checked={status.settings.killSwitch}
              disabled={busy || loading}
              onChange={(event) => {
                void onSetKillSwitch(event.currentTarget.checked);
              }}
            />{' '}
            Emergency AI kill switch
          </label>
        ) : null}
        {status?.hasKey === true ? (
          <button
            type="button"
            className="button button-danger"
            disabled={busy || !status.vaultUnlocked}
            onClick={() => void onRemoveKey()}
          >
            Remove AI key
          </button>
        ) : null}
      </div>
      <p className="muted">
        AI explanations are currently {status?.settings.enabled ? 'ON' : 'OFF'}.
      </p>
    </section>
  );
}
