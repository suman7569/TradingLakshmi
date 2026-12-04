import { LiveSubscription } from '@ocl/shared';
import { z } from 'zod';
import { defineStorageKey } from '../storage/chromeStorage';

export const WEBSOCKET_SUBSCRIPTIONS_KEY = defineStorageKey(
  'session',
  'market.ws.subscriptions',
  z.array(LiveSubscription).max(3000),
);
