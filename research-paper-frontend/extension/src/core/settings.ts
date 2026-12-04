import { z } from 'zod';

export const AppSettingsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  chain: z.strictObject({
    windowSize: z.number().int().min(1).max(50),
    recenterThreshold: z.number().int().min(1).max(50),
  }),
  market: z.strictObject({
    tickBatchIntervalMs: z.number().int().min(50).max(10_000),
    snapshotIntervalSeconds: z.number().int().min(10).max(3_600),
    retentionDays: z.number().int().min(1).max(365),
  }),
  display: z.strictObject({
    theme: z.enum(['system', 'light', 'dark']),
    flashOnChange: z.boolean(),
  }),
  ai: z.strictObject({
    enabled: z.literal(false),
  }),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const DEFAULT_APP_SETTINGS: AppSettings = {
  schemaVersion: 1,
  chain: { windowSize: 15, recenterThreshold: 1 },
  market: {
    tickBatchIntervalMs: 250,
    snapshotIntervalSeconds: 60,
    retentionDays: 2,
  },
  display: { theme: 'system', flashOnChange: true },
  ai: { enabled: false },
};

export function parseAppSettings(value: unknown): AppSettings {
  return AppSettingsSchema.parse(value);
}

export function settingsExport(settings: AppSettings): string {
  return JSON.stringify({ type: 'option-chain-learning-tool-settings', settings }, null, 2);
}

export function settingsImport(text: string): AppSettings {
  const parsed = JSON.parse(text) as unknown;
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !Object.hasOwn(parsed, 'settings')
  )
    throw new Error('This is not an exported settings file.');
  const envelope = parsed as { settings: unknown };
  return parseAppSettings(envelope.settings);
}

export const APP_SETTINGS_STORAGE_KEY = 'ui.appSettings';

export function readStoredAppSettings(
  storage?: { getItem(key: string): string | null },
): AppSettings {
  try {
    const browserStorage =
      storage ??
      (globalThis as unknown as {
        localStorage?: { getItem(key: string): string | null };
      }).localStorage;
    const raw = browserStorage?.getItem(APP_SETTINGS_STORAGE_KEY) ?? null;
    return raw === null ? DEFAULT_APP_SETTINGS : parseAppSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}
