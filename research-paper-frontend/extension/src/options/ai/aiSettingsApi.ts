import { createLogger, aiMessages, type AiEnablePayload, type AiSetupStatus } from '@ocl/shared';
import { AI_CONFIG } from '../../config/aiConfig';
import { chromeRuntime } from '../../core/bus/runtime';
import { createBusClient } from '../../core/bus/client';

export interface AiSettingsApi {
  status: () => Promise<AiSetupStatus>;
  testKey: (apiKey: string, modelId: string) => Promise<void>;
  enable: (payload: AiEnablePayload) => Promise<AiSetupStatus>;
  disable: () => Promise<AiSetupStatus>;
  setKillSwitch: (enabled: boolean) => Promise<AiSetupStatus>;
  removeKey: () => Promise<AiSetupStatus>;
}

export interface GeminiKeyTestDependencies {
  requestHostPermission: () => Promise<boolean>;
  fetch: typeof fetch;
}

async function requestGeminiHostPermission(): Promise<boolean> {
  return chrome.permissions.request({
    origins: [`${new URL(AI_CONFIG.api.baseUrl).origin}/*`],
  });
}

export async function testGeminiKey(
  apiKey: string,
  modelId: string,
  dependencies?: GeminiKeyTestDependencies,
): Promise<void> {
  const key = apiKey.trim();
  const model = modelId.trim();
  if (key.length === 0) throw new Error('Enter your Gemini API key.');
  if (!new RegExp(AI_CONFIG.model.idPattern).test(model))
    throw new Error('Enter a model ID matching the configured format.');

  const requestPermission = dependencies?.requestHostPermission ?? requestGeminiHostPermission;
  const fetchRequest = dependencies?.fetch ?? ((...args) => globalThis.fetch(...args));
  const granted = await requestPermission();
  if (!granted) throw new Error('Gemini API access was not granted; no request was sent.');

  const path = AI_CONFIG.api.getModelPath
    .replace('{apiVersion}', AI_CONFIG.api.apiVersion)
    .replace('{model}', encodeURIComponent(model));
  const url = new URL(path, AI_CONFIG.api.baseUrl);
  let response: Response;
  try {
    response = await fetchRequest(url, {
      method: 'GET',
      headers: { 'x-goog-api-key': key },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
  } catch {
    throw new Error('Could not reach Google to test the key. Check your connection and try again.');
  }

  if (response.status === 200) return;
  if (response.status === 400 || response.status === 401)
    throw new Error('Google rejected this API key. Check the key and try again.');
  if (response.status === 403)
    throw new Error('This key is not allowed to use the Gemini API. Check its Google settings.');
  if (response.status === 404)
    throw new Error('Google could not find this model ID. Check it or choose another model.');
  throw new Error(`Google returned HTTP ${String(response.status)} while testing the key.`);
}

export function createAiSettingsApi(): AiSettingsApi {
  const bus = createBusClient({
    registry: aiMessages,
    self: 'OPTIONS',
    runtime: chromeRuntime(),
    logger: createLogger({ scope: 'options:ai' }),
  });
  return {
    status: () => bus.request('ai.setup.status', {}),
    testKey: testGeminiKey,
    enable: (payload) => bus.request('ai.setup.enable', payload),
    disable: () => bus.request('ai.setup.disable', {}),
    setKillSwitch: (enabled) => bus.request('ai.setup.setKillSwitch', { enabled }),
    removeKey: () => bus.request('ai.setup.removeKey', { confirm: 'REMOVE' }),
  };
}
