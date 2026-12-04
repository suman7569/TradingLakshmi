// Service-worker handlers for the Kite setup wizard (Step 4.1), login (Step 4.2) and the connection
// lifecycle (Step 4.3). Setup is purely local: no network call of any kind (A1) - the unit test
// asserts fetch is never called during setup.
import { AppError, type KiteMessages, type Logger } from '@ocl/shared';
import type { Handlers } from '../bus/server';
import type { Vault } from '../vault/vault';
import type { KiteConnectionService } from './kiteConnection';
import type { KiteLoginService } from './kiteLogin';

export function createKiteSetupHandlers(deps: {
  vault: Vault;
  login: KiteLoginService;
  connection: KiteConnectionService;
  logger: Logger;
}): Handlers<KiteMessages, 'SERVICE_WORKER'> {
  const { vault, login, connection, logger } = deps;
  return {
    'vault.status': async () => {
      const s = await vault.status();
      return {
        exists: s.exists,
        unlocked: s.unlocked,
        autoLockAt: s.autoLockAt ?? null,
        waitUntil: s.waitUntil ?? null,
        failures: s.failures,
        idleMinutes: s.idleMinutes,
        idleChoicesMinutes: [...s.idleChoicesMinutes],
      };
    },
    // Step 4.5. Every vault change is followed by a status reconcile (badge, status bar).
    'vault.lock': async () => {
      await vault.lock();
      await connection.status(); // DISCONNECTED/EXPIRED -> LOCKED; a live session stays (KITE 2.3)
      return {};
    },
    'vault.changePassphrase': async ({ currentPassphrase, newPassphrase }) => {
      // Verifies the current passphrase (counts towards the wrong-passphrase limit), then
      // re-encrypts every entry under a new salt in ONE storage write (vault.rekey).
      await vault.changePassphrase(currentPassphrase, newPassphrase);
      logger.info('vault: passphrase changed by the user');
      return {};
    },
    'vault.setAutoLock': async ({ idleMinutes }) => {
      await vault.setIdleMinutes(idleMinutes);
      return {};
    },
    'vault.reset': async () => {
      const { remote } = await connection.resetAll();
      return { remote };
    },
    'kite.saveCredentials': async ({ apiKey, apiSecret, passphrase }) => {
      const status = await vault.status();
      if (status.exists) {
        // Re-setup of an existing vault (unlock / reset) comes with the vault screens (Step 4.x).
        throw new AppError('VAULT_EXISTS');
      }
      await vault.createVault(passphrase); // checks the minimum length (VAULT_WEAK_PASSPHRASE)
      try {
        await vault.putSecret('kite', { apiKey, apiSecret });
      } catch (error: unknown) {
        await vault.wipe(); // never leave a half-created vault behind
        throw error;
      }
      logger.info('kite: credentials saved to the local vault');
      await connection.status(); // NOT_CONFIGURED -> DISCONNECTED (badge, status bar)
      return { saved: true as const };
    },
    'vault.unlock': async ({ passphrase }) => {
      await vault.unlock(passphrase);
      await connection.status(); // LOCKED -> DISCONNECTED
      return {};
    },
    'kite.login.prepare': async () => {
      await connection.beginConnect(); // refuses NOT_CONFIGURED / LOCKED / CONNECTED
      try {
        return await login.prepare();
      } catch (error: unknown) {
        await connection.loginFailed();
        throw error;
      }
    },
    'kite.login.complete': async ({ finalUrl }) => {
      let shortName: string | null;
      try {
        shortName = (await login.complete(finalUrl)).shortName;
      } catch (error: unknown) {
        await connection.loginFailed();
        throw error;
      }
      try {
        return await connection.loginSucceeded(shortName);
      } catch (error: unknown) {
        // Review K-1: the token was already removed + invalidated; leave CONNECTING too.
        await connection.loginFailed();
        throw error;
      }
    },
    'kite.login.cancel': () => connection.loginFailed(),
    'kite.status': () => connection.status(),
    'kite.basket.credentials': async () => {
      const session = await connection.activeSession();
      return { apiKey: session?.apiKey ?? null };
    },
    'kite.disconnect': () => connection.disconnect(),
    'kite.forget': () => connection.forget(),
    'kite.checkConnection': () => connection.checkConnection(),
  };
}
