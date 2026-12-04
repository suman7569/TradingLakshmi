// Market-data dependencies for side-panel components (Step 5.1), injectable for tests: the bus to
// the service worker and the storage change event for the loader status.
import {
  createLogger,
  marketMessages,
  MarketTickBatch,
  type MarketTickData,
  type MarketMessages,
  type PayloadIn,
  type ResponseOut,
} from '@ocl/shared';
import { createContext, useContext } from 'react';
import { createBusClient } from '../../core/bus/client';
import { chromeRuntime } from '../../core/bus/runtime';

export type MarketRequest = <
  K extends
    | 'market.ws.subscriptions'
    | 'market.quote'
    | 'market.underlyings'
    | 'market.instruments.status'
    | 'market.instruments.load',
>(
  type: K,
  payload: PayloadIn<MarketMessages[K]>,
) => Promise<ResponseOut<MarketMessages[K]>>;

export interface MarketDeps {
  request: MarketRequest;
  /** Calls onChange when the worker stores a new loader status. Returns an unsubscribe. */
  subscribeInstruments?: (onChange: () => void) => () => void;
  /** Receives animation-frame-sized market tick batches from the offscreen WebSocket owner. */
  subscribeTicks?: (onTicks: (ticks: MarketTickData[]) => void) => () => void;
}

const Ctx = createContext<MarketDeps | null>(null);
export const MarketProvider = Ctx.Provider;

export function useMarket(): MarketDeps {
  const deps = useContext(Ctx);
  if (deps === null) throw new Error('MarketProvider missing');
  return deps;
}

export function chromeMarketDeps(): MarketDeps {
  const client = createBusClient({
    registry: marketMessages,
    self: 'SIDE_PANEL',
    runtime: chromeRuntime(),
    logger: createLogger({ scope: 'sidepanel:market' }),
  });
  return {
    request: (type, payload) => client.request(type, payload),
    subscribeInstruments: (onChange) => {
      const listener = (changes: Record<string, unknown>, area: string): void => {
        if (area === 'session' && 'instruments.status' in changes) onChange();
      };
      chrome.storage.onChanged.addListener(listener);
      return () => {
        chrome.storage.onChanged.removeListener(listener);
      };
    },
    subscribeTicks: (onTicks) => {
      const offscreenUrl = chrome.runtime.getURL('/src/offscreen/index.html');
      const listener = (message: unknown, sender: chrome.runtime.MessageSender): void => {
        if (sender.url !== offscreenUrl) return;
        const parsed = MarketTickBatch.safeParse(message);
        if (parsed.success) onTicks(parsed.data.ticks);
      };
      chrome.runtime.onMessage.addListener(listener);
      return () => {
        chrome.runtime.onMessage.removeListener(listener);
      };
    },
  };
}
