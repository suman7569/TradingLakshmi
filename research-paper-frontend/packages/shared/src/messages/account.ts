// Account bus messages (Step 3.8): UI pages ask the service worker, which owns the API client and
// the tokens (AUTH_DESIGN 6). Tokens never cross the bus - only user-facing data does.
import { z } from 'zod';
import {
  AccountExport,
  CancelDeletionBody,
  ChangeEmailBody,
  ChangePasswordBody,
  DeleteAccountBody,
  DeletionResponse,
  EmailBody,
  LoginBody,
  MeResponse,
  ReauthBody,
  RegisterBody,
  ResetPasswordBody,
  SecurityEventPage,
  SessionList,
  StatusResponse,
  UserSummary,
} from '../api/schemas';
import { defineMessage, defineRegistry } from '../bus/contract';

const Empty = z.strictObject({});
const UI = ['SIDE_PANEL'] as const;
// Step 3.9 (F2): above the worker's worst case - refresh + request + retry, each capped at 15 s
// (apiClient) - so the UI never reports a failure for an action the server then completed.
const API_TIMEOUT = 65_000;

function op<T extends string, P extends z.ZodType, R extends z.ZodType>(
  type: T,
  payload: P,
  response: R,
  sensitive: boolean,
  from: readonly ('SIDE_PANEL' | 'POPUP' | 'OPTIONS')[] = UI,
) {
  return defineMessage<T, P, R, 'SERVICE_WORKER'>({
    type,
    payload,
    response,
    from,
    to: 'SERVICE_WORKER',
    timeoutMs: API_TIMEOUT,
    sensitive,
  });
}

export const AccountStatus = z.strictObject({
  signedIn: z.boolean(),
  user: UserSummary.nullable(),
});
export type AccountStatus = z.infer<typeof AccountStatus>;

export const accountMessages = defineRegistry({
  'account.status': op('account.status', Empty, AccountStatus, false, [
    'SIDE_PANEL',
    'POPUP',
    'OPTIONS',
  ]),
  'account.register': op('account.register', RegisterBody, StatusResponse, true),
  'account.resendVerification': op('account.resendVerification', EmailBody, Empty, false),
  'account.login': op('account.login', LoginBody, AccountStatus, true),
  'account.logout': op('account.logout', Empty, Empty, false),
  'account.logoutAll': op('account.logoutAll', Empty, Empty, false),
  'account.forgotPassword': op('account.forgotPassword', EmailBody, Empty, false),
  'account.resetPassword': op('account.resetPassword', ResetPasswordBody, Empty, true),
  'account.me': op('account.me', Empty, MeResponse, false),
  'account.changePassword': op('account.changePassword', ChangePasswordBody, Empty, true),
  'account.changeEmail': op('account.changeEmail', ChangeEmailBody, StatusResponse, true),
  'account.sessions': op('account.sessions', Empty, SessionList, false),
  'account.revokeSession': op(
    'account.revokeSession',
    z.strictObject({ id: z.uuid() }),
    Empty,
    false,
  ),
  'account.securityEvents': op(
    'account.securityEvents',
    z.strictObject({
      cursor: z.string().max(64).nullable(),
      limit: z.number().int().min(1).max(100),
    }),
    SecurityEventPage,
    false,
  ),
  'account.reauth': op('account.reauth', ReauthBody, Empty, true),
  'account.export': op('account.export', Empty, AccountExport, true),
  'account.delete': op('account.delete', DeleteAccountBody, DeletionResponse, true),
  'account.cancelDeletion': op('account.cancelDeletion', CancelDeletionBody, Empty, true),
});
export type AccountMessages = typeof accountMessages;
