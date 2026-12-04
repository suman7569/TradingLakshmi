// In-memory fake of the chrome.* APIs used by core modules (TEST_STRATEGY 3.1).
// This file is the ONLY place chrome is faked. Test-only: never imported by src/.
import type { MessageListener, RuntimeLike, SenderLike } from '../../src/core/bus/runtime';
import type { StorageAreaLike, StorageAreas } from '../../src/core/storage/chromeStorage';

export const __TEST_ONLY__ = 'OCL_TEST_ONLY_7f3c';

export const FAKE_EXTENSION_ID = 'meifdjhfogjajeieamkoadpeigcaglpp';
export const SW_SCRIPT = 'service-worker-loader.js';
export const PAGES = {
  SIDE_PANEL: '/src/sidepanel/index.html',
  POPUP: '/src/popup/index.html',
  OPTIONS: '/src/options/index.html',
  OFFSCREEN: '/src/offscreen/index.html',
  SERVICE_WORKER: `/${SW_SCRIPT}`,
} as const;

/** chrome.runtime messages are JSON-serialised between contexts. */
const clone = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

interface Endpoint {
  sender: SenderLike;
  listeners: Set<MessageListener>;
}

/**
 * A fake "extension": several contexts (endpoints) share one message hub, like Chrome
 * delivering runtime messages to every other context of the same extension.
 */
export class FakeExtension {
  readonly id: string;
  private readonly endpoints: Endpoint[] = [];

  constructor(id = FAKE_EXTENSION_ID) {
    this.id = id;
  }

  /** A runtime as seen from the context at `path` (e.g. PAGES.SIDE_PANEL). */
  runtime(path: string): RuntimeLike {
    const endpoint: Endpoint = {
      sender: {
        id: this.id,
        url: `chrome-extension://${this.id}${path}`,
        origin: `chrome-extension://${this.id}`,
      },
      listeners: new Set(),
    };
    this.endpoints.push(endpoint);
    return {
      id: this.id,
      getManifest: () => ({ background: { service_worker: SW_SCRIPT, type: 'module' } }),
      sendMessage: (message) => this.dispatch(message, endpoint.sender, endpoint),
      onMessage: {
        addListener: (l) => endpoint.listeners.add(l),
        removeListener: (l) => endpoint.listeners.delete(l),
      },
    };
  }

  /** Delivers a message with an arbitrary (possibly forged) sender to all listeners. */
  deliver(message: unknown, sender: SenderLike): Promise<unknown> {
    return this.dispatch(message, sender, null);
  }

  private dispatch(message: unknown, sender: SenderLike, from: Endpoint | null): Promise<unknown> {
    const targets = this.endpoints.filter((e) => e !== from && e.listeners.size > 0);
    if (targets.length === 0) {
      return Promise.reject(
        new Error('Could not establish connection. Receiving end does not exist.'),
      );
    }
    const payload = clone(message);
    return new Promise((resolve) => {
      const state = { settled: false };
      let asyncPending = 0;
      const respond = (response?: unknown): void => {
        if (state.settled) return;
        state.settled = true;
        resolve(clone(response));
      };
      for (const target of targets) {
        for (const listener of target.listeners) {
          const keepOpen = listener(payload, { ...sender }, respond);
          if (keepOpen === true) asyncPending++;
        }
      }
      // Nobody answered synchronously and nobody kept the channel open.
      if (!state.settled && asyncPending === 0) respond(undefined);
    });
  }
}

/** In-memory chrome.storage area (values JSON-cloned like the real one). */
export class FakeStorageArea implements StorageAreaLike {
  readonly data = new Map<string, unknown>();
  failNext: Error | null = null;
  setCalls = 0;

  private maybeFail(): void {
    if (this.failNext !== null) {
      const error = this.failNext;
      this.failNext = null;
      throw error;
    }
  }

  get(keys: string | string[]): Promise<Record<string, unknown>> {
    this.maybeFail();
    const out: Record<string, unknown> = {};
    for (const k of Array.isArray(keys) ? keys : [keys]) {
      if (this.data.has(k)) out[k] = clone(this.data.get(k));
    }
    return Promise.resolve(out);
  }

  set(items: Record<string, unknown>): Promise<void> {
    this.maybeFail();
    this.setCalls++;
    for (const [k, v] of Object.entries(items)) this.data.set(k, clone(v));
    return Promise.resolve();
  }

  remove(keys: string | string[]): Promise<void> {
    this.maybeFail();
    for (const k of Array.isArray(keys) ? keys : [keys]) this.data.delete(k);
    return Promise.resolve();
  }

  /** Everything stored, as one JSON string (for plaintext scans). */
  dump(): string {
    return JSON.stringify(Object.fromEntries(this.data));
  }
}

export function fakeStorageAreas(): StorageAreas & {
  local: FakeStorageArea;
  session: FakeStorageArea;
} {
  return { local: new FakeStorageArea(), session: new FakeStorageArea() };
}
