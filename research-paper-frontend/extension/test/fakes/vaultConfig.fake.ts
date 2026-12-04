// Vault configs for tests. The production schema refuses fewer than 600,000 PBKDF2
// iterations; unit tests use a low count ONLY through this test-only helper so the suite
// stays fast. One test (vault.test.ts) runs at the real 600,000 to prove the floor.
// TEST_STRATEGY 3.1: lowered "only via test config with an explicit TEST_ONLY marker".
import { DEFAULT_VAULT_CONFIG, type VaultConfig } from '../../src/core/vault/config';

export const __TEST_ONLY__ = 'OCL_TEST_ONLY_7f3c';

export function testVaultConfig(
  overrides: Partial<Pick<VaultConfig, 'iterations' | 'minPassphraseLength' | 'attempts'>> & {
    autoLock?: Partial<VaultConfig['autoLock']>;
  } = {},
): VaultConfig {
  // Deliberately bypasses VaultConfigSchema (keeps the brand of the default) - never in src/.
  const { autoLock, ...rest } = overrides;
  return {
    ...DEFAULT_VAULT_CONFIG,
    iterations: 1_000,
    ...rest,
    autoLock: { ...DEFAULT_VAULT_CONFIG.autoLock, ...autoLock },
  };
}
