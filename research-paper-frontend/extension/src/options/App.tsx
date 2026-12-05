import { useEffect, useState } from 'react';
import { createLogger } from '@ocl/shared';
import {
  APP_SETTINGS_STORAGE_KEY,
  settingsExport,
  settingsImport,
  type AppSettings,
} from '../core/settings';
import { readStoredAppSettings } from '../shared/appSettingsStorage';
import { createAiUsageRepository, type AiUsageRepository } from '../core/ai/usage';
import { chromeStorageAreas, createTypedStorage } from '../core/storage/chromeStorage';
import { AiSettingsSection } from './ai/AiSettingsSection';
import { createAiSettingsApi, type AiSettingsApi } from './ai/aiSettingsApi';

const DISCLAIMER_KEY = 'ui.disclaimerAccepted';

function readSettings(): AppSettings {
  return readStoredAppSettings();
}

export function clearLocalMarketData(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('optionchain');
    request.onsuccess = () => {
      resolve();
    };
    request.onerror = () => {
      reject(request.error ?? new Error('Could not clear local data.'));
    };
    request.onblocked = () => {
      reject(new Error('Close other extension pages, then try again.'));
    };
  });
}

export function App({
  aiApi,
  aiUsageRepository,
}: {
  aiApi?: AiSettingsApi;
  aiUsageRepository?: AiUsageRepository;
} = {}): React.JSX.Element {
  const [settings, setSettings] = useState<AppSettings>(() => readSettings());
  const [settingsApi] = useState(() => aiApi ?? createAiSettingsApi());
  const [usageRepository] = useState(
    () =>
      aiUsageRepository ??
      createAiUsageRepository(
        createTypedStorage(chromeStorageAreas(), createLogger({ scope: 'options:ai-usage' })),
      ),
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [disclaimerAccepted, setDisclaimerAccepted] = useState(
    () => localStorage.getItem(DISCLAIMER_KEY) === 'accepted',
  );

  useEffect(() => {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    if (settings.display.theme === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', settings.display.theme);
  }, [settings.display.theme]);

  const update = <K extends 'chain' | 'market' | 'display'>(
    section: K,
    patch: Partial<AppSettings[K]>,
  ): void => {
    setSettings((current) => ({
      ...current,
      [section]: { ...current[section], ...patch },
    }));
  };

  const exportSettings = (): void => {
    const blob = new Blob([settingsExport(settings)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'option-chain-settings.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  const importSettings = async (file: File): Promise<void> => {
    try {
      setSettings(settingsImport(await file.text()));
      setNotice('Settings imported.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not import settings.');
    }
  };

  const clearData = async (): Promise<void> => {
    if (
      !window.confirm(
        'Clear all local market, snapshot, journal, and alert data? This does not remove encrypted Kite credentials.',
      )
    )
      return;
    try {
      await clearLocalMarketData();
      setNotice('Local market and app data cleared. Reload the extension to rebuild the database.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not clear local data.');
    }
  };

  return (
    <main className="settings-page">
      <h1 data-testid="options-title">Settings</h1>
      {notice === null ? null : (
        <p role="status" className="toast">
          {notice}
        </p>
      )}

      <section className="card" aria-labelledby="chain-settings-title">
        <h2 id="chain-settings-title">Chain display</h2>
        <label>
          Strikes each side
          <input
            className="input"
            type="number"
            min={1}
            max={50}
            value={settings.chain.windowSize}
            onChange={(event) => {
              update('chain', { windowSize: Number(event.currentTarget.value) });
            }}
          />
        </label>
        <label>
          Re-center threshold (strikes)
          <input
            className="input"
            type="number"
            min={1}
            max={50}
            value={settings.chain.recenterThreshold}
            onChange={(event) => {
              update('chain', { recenterThreshold: Number(event.currentTarget.value) });
            }}
          />
        </label>
      </section>

      <section className="card" aria-labelledby="market-settings-title">
        <h2 id="market-settings-title">Market data</h2>
        <label>
          Tick batch interval (ms)
          <input
            className="input"
            type="number"
            min={50}
            max={10000}
            value={settings.market.tickBatchIntervalMs}
            onChange={(event) => {
              update('market', { tickBatchIntervalMs: Number(event.currentTarget.value) });
            }}
          />
        </label>
        <label>
          Snapshot interval (seconds)
          <input
            className="input"
            type="number"
            min={10}
            max={3600}
            value={settings.market.snapshotIntervalSeconds}
            onChange={(event) => {
              update('market', { snapshotIntervalSeconds: Number(event.currentTarget.value) });
            }}
          />
        </label>
        <label>
          Retention (days)
          <input
            className="input"
            type="number"
            min={1}
            max={365}
            value={settings.market.retentionDays}
            onChange={(event) => {
              update('market', { retentionDays: Number(event.currentTarget.value) });
            }}
          />
        </label>
      </section>

      <section className="card" aria-labelledby="display-settings-title">
        <h2 id="display-settings-title">Display</h2>
        <label>
          Theme
          <select
            className="select"
            value={settings.display.theme}
            onChange={(event) => {
              update('display', {
                theme: event.currentTarget.value as AppSettings['display']['theme'],
              });
            }}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.display.flashOnChange}
            onChange={(event) => {
              update('display', { flashOnChange: event.currentTarget.checked });
            }}
          />{' '}
          Flash cells on change
        </label>
      </section>

      <AiSettingsSection api={settingsApi} usageRepository={usageRepository} />

      <section className="card" aria-labelledby="data-settings-title">
        <h2 id="data-settings-title">Data and settings</h2>
        <div className="actions">
          <button type="button" className="button" onClick={exportSettings}>
            Export settings JSON
          </button>
          <label className="button">
            Import settings JSON
            <input
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file !== undefined) void importSettings(file);
              }}
            />
          </label>
          <button type="button" className="button button-danger" onClick={() => void clearData()}>
            Clear local data
          </button>
        </div>
      </section>

      <section className="card" aria-labelledby="about-title">
        <h2 id="about-title">About and disclaimer</h2>
        <p>
          <strong>Educational use only.</strong> This tool describes option-chain data and never
          places orders or gives investment advice.
        </p>
        <p>Version 0.0.1 · schema 1</p>
        <h3>Config sources and dates</h3>
        <ul>
          <li>Analytics config: analytics.v1.json · technical assumptions</li>
          <li>Kite config: checked 2026-11-29</li>
          <li>Market calendar: calendar.v1.json · checked 2026-11-29</li>
        </ul>
        <h3>Licences</h3>
        <p>visx — MIT; React — MIT; Zod — MIT.</p>
        <label>
          <input
            type="checkbox"
            checked={disclaimerAccepted}
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              setDisclaimerAccepted(checked);
              localStorage.setItem(DISCLAIMER_KEY, checked ? 'accepted' : 'not-accepted');
            }}
          />{' '}
          I understand this educational disclaimer
        </label>
      </section>
    </main>
  );
}
