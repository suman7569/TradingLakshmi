import {
  APP_SETTINGS_STORAGE_KEY,
  DEFAULT_APP_SETTINGS,
  parseAppSettings,
  type AppSettings,
} from '../core/settings';

export function readStoredAppSettings(storage?: {
  getItem(key: string): string | null;
}): AppSettings {
  try {
    const browserStorage =
      storage ??
      (
        globalThis as typeof globalThis & {
          localStorage?: { getItem(key: string): string | null };
        }
      ).localStorage;
    const raw = browserStorage.getItem(APP_SETTINGS_STORAGE_KEY);
    return raw === null ? DEFAULT_APP_SETTINGS : parseAppSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}
