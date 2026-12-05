import { createLogger, aiMessages, type AiSetupStatus } from '@ocl/shared';
import { createBusClient } from '../../core/bus/client';
import { chromeRuntime } from '../../core/bus/runtime';

export interface AiPanelApi {
  status: () => Promise<AiSetupStatus>;
  getKey: () => Promise<{ apiKey: string }>;
  setKillSwitch: (enabled: boolean) => Promise<AiSetupStatus>;
}

export function createAiPanelApi(): AiPanelApi {
  const bus = createBusClient({
    registry: aiMessages,
    self: 'SIDE_PANEL',
    runtime: chromeRuntime(),
    logger: createLogger({ scope: 'sidepanel:ai' }),
  });
  return {
    status: () => bus.request('ai.setup.status', {}),
    getKey: () => bus.request('ai.getKey', {}),
    setKillSwitch: (enabled) => bus.request('ai.setup.setKillSwitch', { enabled }),
  };
}
