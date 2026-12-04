// Service-worker handlers for the account bus messages (Step 3.8). They call the backend through
// the ApiClient and keep tokens inside the worker: the UI receives user data, never tokens.
import {
  AccessTokenResponse,
  AccountExport,
  type AccountMessages,
  type AccountStatus,
  AppError,
  DeletionResponse,
  type Logger,
  MeResponse,
  SecurityEventPage,
  SessionList,
  StatusResponse,
  TokenResponse,
} from '@ocl/shared';
import type { Handlers } from '../bus/server';
import type { ApiClient } from './apiClient';
import type { TokenStore } from './tokenStore';

/** "Chrome on Windows" from the user agent - the session label shown in the sessions list. */
export function deviceLabel(userAgent: string): string {
  const os = /Windows/i.test(userAgent)
    ? 'Windows'
    : /CrOS/i.test(userAgent)
      ? 'ChromeOS'
      : /Mac OS X|Macintosh/i.test(userAgent)
        ? 'macOS'
        : /Android/i.test(userAgent)
          ? 'Android'
          : /Linux/i.test(userAgent)
            ? 'Linux'
            : 'unknown system';
  const browser = userAgent.includes('Edg/')
    ? 'Edge'
    : userAgent.includes('OPR/')
      ? 'Opera'
      : 'Chrome';
  return `${browser} on ${os}`;
}

export interface AccountHandlerDeps {
  api: ApiClient;
  tokens: TokenStore;
  logger: Logger;
  userAgent: string;
}

export function createAccountHandlers(
  deps: AccountHandlerDeps,
): Handlers<AccountMessages, 'SERVICE_WORKER'> {
  const { api, tokens, logger } = deps;

  const status = async (): Promise<AccountStatus> => {
    const [refresh, user] = await Promise.all([tokens.getRefresh(), tokens.getUser()]);
    return { signedIn: refresh !== undefined, user: refresh !== undefined ? (user ?? null) : null };
  };

  return {
    'account.status': status,

    'account.register': (body) =>
      api.call({
        method: 'POST',
        path: '/api/v1/auth/register',
        body,
        auth: false,
        schema: StatusResponse,
      }),

    'account.resendVerification': async (body) => {
      await api.call({
        method: 'POST',
        path: '/api/v1/auth/resend-verification',
        body,
        auth: false,
      });
      return {};
    },

    'account.login': async (body) => {
      const result = await api.call({
        method: 'POST',
        path: '/api/v1/auth/login',
        body: { ...body, deviceLabel: body.deviceLabel ?? deviceLabel(deps.userAgent) },
        auth: false,
        schema: TokenResponse,
      });
      await tokens.save(result);
      logger.info('account: signed in');
      return { signedIn: true, user: result.user };
    },

    'account.logout': async () => {
      const refreshToken = await tokens.getRefresh();
      try {
        if (refreshToken !== undefined) {
          await api.call({ method: 'POST', path: '/api/v1/auth/logout', body: { refreshToken } });
        }
      } catch (error: unknown) {
        // AUTH_DESIGN 6 mitigation 6: logout clears local tokens even if the server call fails.
        logger.warn('account: server logout failed, clearing locally', {
          code: AppError.from(error).code,
        });
      } finally {
        await tokens.clear();
      }
      return {};
    },

    'account.logoutAll': async () => {
      // Step 3.9 (F1): this is the "panic button" - only report success when the server really
      // revoked every session. On a temporary failure the session is kept so the user can retry.
      try {
        await api.call({ method: 'POST', path: '/api/v1/auth/logout-all' });
      } catch (error: unknown) {
        const code = AppError.from(error).code;
        if (code === 'SESSION_EXPIRED' || code === 'NOT_SIGNED_IN') await tokens.clear();
        throw error;
      }
      await tokens.clear();
      return {};
    },

    'account.forgotPassword': async (body) => {
      await api.call({ method: 'POST', path: '/api/v1/auth/forgot-password', body, auth: false });
      return {};
    },

    'account.resetPassword': async (body) => {
      await api.call({ method: 'POST', path: '/api/v1/auth/reset-password', body, auth: false });
      return {};
    },

    'account.me': () => api.call({ method: 'GET', path: '/api/v1/me', schema: MeResponse }),

    'account.changePassword': async (body) => {
      await api.call({ method: 'PATCH', path: '/api/v1/account/password', body });
      // token_version was bumped: this access token is dead; the kept refresh token gets a new one.
      await tokens.dropAccess();
      return {};
    },

    'account.changeEmail': (body) =>
      api.call({ method: 'PATCH', path: '/api/v1/account/email', body, schema: StatusResponse }),

    'account.sessions': () =>
      api.call({ method: 'GET', path: '/api/v1/account/sessions', schema: SessionList }),

    'account.revokeSession': async ({ id }) => {
      await api.call({
        method: 'DELETE',
        path: `/api/v1/account/sessions/${encodeURIComponent(id)}`,
      });
      return {};
    },

    'account.securityEvents': ({ cursor, limit }) => {
      const query = new URLSearchParams({ limit: String(limit) });
      if (cursor !== null) query.set('cursor', cursor);
      return api.call({
        method: 'GET',
        path: `/api/v1/account/security-events?${query.toString()}`,
        schema: SecurityEventPage,
      });
    },

    'account.reauth': async (body) => {
      const result = await api.call({
        method: 'POST',
        path: '/api/v1/auth/reauth',
        body,
        schema: AccessTokenResponse,
      });
      await tokens.saveAccess(result.accessToken, result.accessTokenExpiresAt);
      return {};
    },

    'account.export': () =>
      api.call({ method: 'GET', path: '/api/v1/account/export', schema: AccountExport }),

    'account.delete': async (body) => {
      const result = await api.call({
        method: 'POST',
        path: '/api/v1/account/delete',
        body,
        schema: DeletionResponse,
      });
      await tokens.clear(); // every session was revoked server-side
      return result;
    },

    'account.cancelDeletion': async (body) => {
      await api.call({ method: 'POST', path: '/api/v1/auth/cancel-deletion', body, auth: false });
      return {};
    },
  };
}
