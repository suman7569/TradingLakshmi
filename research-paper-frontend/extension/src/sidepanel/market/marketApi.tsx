// Market-data dependencies for side-panel components (Step 5.1), injectable for tests: the bus to
// the service worker and the storage change event for the loader status.
import {
  AppError,
  createLogger,
  marketMessages,
  MarketTickBatch,
  WebSocketStatus,
  type WebSocketStatus as WebSocketStatusData,
  type MarketTickData,
  type MarketMessages,
  type PayloadIn,
  type ResponseOut,
} from '@ocl/shared';
import { createContext, useContext } from 'react';
import { createBusClient } from '../../core/bus/client';
import { chromeRuntime } from '../../core/bus/runtime';

const logger = createLogger({ scope: 'sidepanel:market' });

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
  subscribeWebSocketStatus?: (onStatus: (status: WebSocketStatusData) => void) => () => void;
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
    subscribeWebSocketStatus: (onStatus) => {
      const readStatus = (): void => {
        void chrome.storage.session
          .get('market.ws.status')
          .then((values) => {
            const parsed = WebSocketStatus.safeParse(values['market.ws.status']);
            if (parsed.success) onStatus(parsed.data);
            else logger.warn('market websocket: invalid stored status');
          })
          .catch((error: unknown) => {
            logger.warn('market websocket: status read failed', {
              code: AppError.from(error).code,
            });
          });
      };
      const listener = (
        changes: Record<string, chrome.storage.StorageChange>,
        area: string,
      ): void => {
        if (area !== 'session' || !('market.ws.status' in changes)) return;
        const parsed = WebSocketStatus.safeParse(changes['market.ws.status'].newValue);
        if (parsed.success) onStatus(parsed.data);
        else logger.warn('market websocket: invalid status update');
      };
      chrome.storage.onChanged.addListener(listener);
      readStatus();
      return () => {
        chrome.storage.onChanged.removeListener(listener);
      };
    },
  };
}
