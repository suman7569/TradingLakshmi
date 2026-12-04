// How screens talk to the service worker: a typed request function in React context. The app
// provides the real bus client; component tests provide a fake (no chrome.* needed).
import {
  type AccountMessages,
  accountMessages,
  AppError,
  createLogger,
  type PayloadIn,
  type ResponseOut,
} from '@ocl/shared';
import { createContext, useContext } from 'react';
import { createBusClient } from '../../core/bus/client';
import { chromeRuntime } from '../../core/bus/runtime';

export type AccountRequest = <K extends keyof AccountMessages>(
  type: K,
  payload: PayloadIn<AccountMessages[K]>,
) => Promise<ResponseOut<AccountMessages[K]>>;

const AccountApiContext = createContext<AccountRequest | null>(null);
export const AccountApiProvider = AccountApiContext.Provider;

export function useAccountApi(): AccountRequest {
  const request = useContext(AccountApiContext);
  if (request === null) throw new Error('AccountApiProvider missing');
  return request;
}

/** Real transport: the bus to the service worker (only inside the extension). */
export function busAccountRequest(): AccountRequest {
  const client = createBusClient({
    registry: accountMessages,
    self: 'SIDE_PANEL',
    runtime: chromeRuntime(),
    logger: createLogger({ scope: 'sidepanel:bus' }),
  });
  return (type, payload) => client.request(type, payload);
}

/** Anything thrown -> AppError (for display). */
export function asAppError(error: unknown): AppError {
  return AppError.from(error);
}
