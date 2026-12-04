// What the wizard needs from the outside world, injectable for tests: the bus to the service
// worker, the Kite redirect URL (chrome.identity) and the clipboard.
import {
  createLogger,
  kiteMessages,
  type KiteMessages,
  type PayloadIn,
  type ResponseOut,
} from '@ocl/shared';
import { createContext, useContext } from 'react';
import { createBusClient } from '../../core/bus/client';
import { chromeRuntime } from '../../core/bus/runtime';

export type KiteRequest = <K extends keyof KiteMessages>(
  type: K,
  payload: PayloadIn<KiteMessages[K]>,
) => Promise<ResponseOut<KiteMessages[K]>>;

export interface KiteSetupDeps {
  request: KiteRequest;
  /** chrome.identity.getRedirectURL() - "https://<extension-id>.chromiumapp.org/". */
  redirectUrl: () => string;
  copyText: (text: string) => Promise<void>;
  /** chrome.identity.launchWebAuthFlow (interactive): resolves with the final redirect URL. */
  launchWebAuthFlow: (url: string) => Promise<string | undefined>;
  /**
   * Step 4.3: calls `onChange` whenever the worker stores a new Kite status (storage.session
   * 'kite.status' change event = API_CONTRACTS `kite.status.changed`). Returns an unsubscribe.
   */
  subscribeStatus?: (onChange: () => void) => () => void;
  /** Step 4.5: same, for the vault keys (lock/unlock, attempts, settings, meta). */
  subscribeVault?: (onChange: () => void) => () => void;
}

const KiteSetupContext = createContext<KiteSetupDeps | null>(null);
export const KiteSetupProvider = KiteSetupContext.Provider;

export function useKiteSetup(): KiteSetupDeps {
  const deps = useContext(KiteSetupContext);
  if (deps === null) throw new Error('KiteSetupProvider missing');
  return deps;
}

/** Real dependencies (inside the extension only). */
export function chromeKiteSetupDeps(): KiteSetupDeps {
  const client = createBusClient({
    registry: kiteMessages,
    self: 'SIDE_PANEL',
    runtime: chromeRuntime(),
    logger: createLogger({ scope: 'sidepanel:kite' }),
  });
  return {
    request: (type, payload) => client.request(type, payload),
    redirectUrl: () => chrome.identity.getRedirectURL(),
    copyText: (text) => navigator.clipboard.writeText(text),
    launchWebAuthFlow: (url) => chrome.identity.launchWebAuthFlow({ url, interactive: true }),
    subscribeStatus: (onChange) => {
      // Only the fact "it changed" is used; the page then asks the worker (kite.status) for the
      // masked view - the raw record is never rendered.
      const listener = (changes: Record<string, unknown>, area: string): void => {
        if (area === 'session' && 'kite.status' in changes) onChange();
      };
      chrome.storage.onChanged.addListener(listener);
      return () => {
        chrome.storage.onChanged.removeListener(listener);
      };
    },
    subscribeVault: (onChange) => {
      const keys = ['vault.unlocked', 'vault.meta', 'vault.attempts', 'vault.settings'];
      const listener = (changes: Record<string, unknown>): void => {
        if (keys.some((k) => k in changes)) onChange();
      };
      chrome.storage.onChanged.addListener(listener);
      return () => {
        chrome.storage.onChanged.removeListener(listener);
      };
    },
  };
}
