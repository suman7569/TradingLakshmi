import { describe, expect, it, vi } from 'vitest';
import { APP_SETTINGS_STORAGE_KEY, DEFAULT_APP_SETTINGS } from '../../src/core/settings';
import { readStoredAppSettings } from '../../src/shared/appSettingsStorage';

describe('readStoredAppSettings', () => {
  it('reads and validates saved settings from the supplied storage', () => {
    const getItem = vi.fn(() => JSON.stringify(DEFAULT_APP_SETTINGS));

    expect(readStoredAppSettings({ getItem })).toEqual(DEFAULT_APP_SETTINGS);
    expect(getItem).toHaveBeenCalledWith(APP_SETTINGS_STORAGE_KEY);
  });

  it('uses defaults when storage has no saved settings', () => {
    expect(readStoredAppSettings({ getItem: () => null })).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('falls back to defaults for malformed saved settings', () => {
    expect(readStoredAppSettings({ getItem: () => '{invalid' })).toEqual(DEFAULT_APP_SETTINGS);
  });
});
