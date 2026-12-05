// AppError standard (Step 2.3, OPS-02). One error type for every extension context.
//
// Spring analogy: like a custom RuntimeException with an error code enum, where
// `userMessage` is what a @ControllerAdvice would put in problem+json "detail",
// `safeDetails` are the extra fields that are safe to show/log, and `cause` is the
// wrapped exception that stays inside the process (never sent over the message bus).
import { z } from 'zod';
import { redact } from '../logger/redact';

/** Default user message and retry hint for every code. Plain language, no internals. */
const CATALOGUE = {
  INTERNAL: { userMessage: 'Something went wrong inside the extension.', retryable: false },
  INVALID_MESSAGE: {
    userMessage: 'The extension received a message it could not understand.',
    retryable: false,
  },
  FORBIDDEN_SENDER: {
    userMessage: 'This part of the extension is not allowed to make that request.',
    retryable: false,
  },
  MESSAGE_TIMEOUT: {
    userMessage: 'The extension took too long to answer. Please try again.',
    retryable: true,
  },
  NO_RECEIVER: {
    userMessage: 'The extension part that handles this is not running. Please try again.',
    retryable: true,
  },
  STORAGE_INVALID_VALUE: {
    userMessage: 'Saved extension data is damaged or in an old format.',
    retryable: false,
  },
  STORAGE_FAILED: { userMessage: 'The browser could not save extension data.', retryable: true },
  DB_VERSION_NEWER: {
    userMessage: 'Local data was created by a newer version of the extension. Please update it.',
    retryable: false,
  },
  DB_BLOCKED: {
    userMessage: 'Another extension window is using old local data. Close it and try again.',
    retryable: true,
  },
  DB_MIGRATION_FAILED: {
    userMessage: 'Local data could not be upgraded. Your existing data was kept.',
    retryable: false,
  },
  DB_INVALID_RECORD: { userMessage: 'A saved local record is damaged.', retryable: false },
  DB_FAILED: { userMessage: 'The browser could not read or write local data.', retryable: true },
  VAULT_NOT_FOUND: { userMessage: 'No vault has been set up yet.', retryable: false },
  VAULT_EXISTS: { userMessage: 'A vault already exists in this browser.', retryable: false },
  VAULT_LOCKED: { userMessage: 'Unlock your vault first.', retryable: false },
  VAULT_WRONG_PASSPHRASE: { userMessage: 'Wrong passphrase.', retryable: true },
  VAULT_WAIT: {
    userMessage: 'Too many wrong passphrases. Please wait before trying again.',
    retryable: true,
  },
  VAULT_WEAK_PASSPHRASE: { userMessage: 'This passphrase is too short.', retryable: false },
  VAULT_CORRUPT: {
    userMessage: 'Saved keys are damaged or were changed outside the extension. Reset the vault.',
    retryable: false,
  },
  AI_KEY_INVALID: {
    userMessage:
      'Google did not accept this API key. Check it in Settings > AI or create a new key in Google AI Studio.',
    retryable: false,
  },
  AI_DISABLED: { userMessage: 'AI explanations are turned off. Enable them in Settings > AI.', retryable: false },
  AI_KEY_MISSING: { userMessage: 'Set up a Gemini API key in Settings > AI.', retryable: false },
  AI_KEY_NOT_PERMITTED: {
    userMessage:
      'This key is not allowed to use the Gemini API. Check its settings in Google AI Studio.',
    retryable: false,
  },
  AI_QUOTA_EXCEEDED: {
    userMessage:
      'Google says this key has reached its usage limit. Try again later or check your Google AI Studio limits.',
    retryable: false,
  },
  AI_NOT_AVAILABLE_FOR_KEY: {
    userMessage: 'Gemini API access is not available for this key or region.',
    retryable: false,
  },
  AI_MODEL_NOT_FOUND: {
    userMessage: 'This Gemini model is unavailable. Update the model ID in Settings > AI.',
    retryable: false,
  },
  AI_PROMPT_BLOCKED: {
    userMessage:
      'I cannot give trading advice or predictions. I can explain the related concept for learning.',
    retryable: false,
  },
  AI_RESPONSE_BLOCKED: {
    userMessage: "Google's safety filters stopped this answer.",
    retryable: false,
  },
  AI_BAD_REQUEST: {
    userMessage: 'Google did not accept the Gemini request. Check the AI settings and try again.',
    retryable: false,
  },
  AI_SERVER_ERROR: {
    userMessage: "Google's Gemini service had an error. Please try again.",
    retryable: true,
  },
  AI_SERVICE_BUSY: {
    userMessage: "Google's Gemini service is busy. Please try again shortly.",
    retryable: true,
  },
  AI_SERVER_TIMEOUT: {
    userMessage: "Google's Gemini service took too long to respond.",
    retryable: true,
  },
  AI_NETWORK_ERROR: {
    userMessage: 'Could not reach Google. Check your connection and try again.',
    retryable: true,
  },
  AI_TIMEOUT: {
    userMessage: 'The Gemini response took too long and was stopped.',
    retryable: true,
  },
  AI_CANCELLED: { userMessage: 'The Gemini request was cancelled.', retryable: false },
  AI_RESPONSE_INVALID: {
    userMessage: 'Google returned a Gemini response the extension could not read.',
    retryable: false,
  },
  AI_REQUEST_FAILED: {
    userMessage: 'Google could not complete the Gemini request.',
    retryable: false,
  },
  AI_CONTEXT_INVALID: {
    userMessage:
      'Option-chain context could not be prepared safely. Refresh the data and try again.',
    retryable: false,
  },
  AI_NO_DATA: {
    userMessage: 'No option-chain data to explain yet.',
    retryable: false,
  },
  AI_CONTEXT_TOO_LARGE: {
    userMessage: 'Too much data to send; narrow the view.',
    retryable: false,
  },
  AI_OUTPUT_BLOCKED: {
    userMessage:
      'This answer was hidden because it looked like trading advice or a prediction. This tool only explains data for learning.',
    retryable: false,
  },
  AI_PROMPT_INVALID: {
    userMessage: 'The AI prompt template is unavailable or invalid. Please update the extension.',
    retryable: false,
  },
  // Backend API (Step 3.8): problem+json types mapped in api/problem.ts.
  API_UNAVAILABLE: {
    userMessage: 'Could not reach the account server. Check your connection and try again.',
    retryable: true,
  },
  API_UNEXPECTED: {
    userMessage: 'The account server sent an unexpected answer. Please try again later.',
    retryable: true,
  },
  NOT_SIGNED_IN: { userMessage: 'Please sign in first.', retryable: false },
  SESSION_EXPIRED: {
    userMessage: 'Your session has ended. Please sign in again.',
    retryable: false,
  },
  INVALID_CREDENTIALS: { userMessage: 'Email or password is incorrect.', retryable: true },
  EMAIL_NOT_VERIFIED: {
    userMessage: 'Confirm your email address first. You can request a new link.',
    retryable: false,
  },
  ACCOUNT_DELETION_PENDING: {
    userMessage: 'This account is scheduled for deletion. You can cancel the deletion.',
    retryable: false,
  },
  VALIDATION_FAILED: { userMessage: 'Please check the highlighted fields.', retryable: false },
  RATE_LIMITED: { userMessage: 'Too many attempts. Please wait and try again.', retryable: true },
  LINK_INVALID: {
    userMessage: 'This link is invalid or has expired. Request a new one.',
    retryable: false,
  },
  EMAIL_UNAVAILABLE: { userMessage: 'This email address is not available.', retryable: false },
  RECENT_AUTH_REQUIRED: {
    userMessage: 'Please confirm your password to continue.',
    retryable: false,
  },
  CONSENT_OUTDATED: {
    userMessage: 'The terms or privacy notice changed. Please review and accept them again.',
    retryable: false,
  },
  DELETION_NOT_PENDING: { userMessage: 'No account deletion is pending.', retryable: false },
  NOT_FOUND: { userMessage: 'This item no longer exists.', retryable: false },
  // Kite Connect (Step 4.2). Kite's own message text is never shown (it may change or leak details).
  KITE_NOT_SET_UP: { userMessage: 'Set up your Kite keys first.', retryable: false },
  KITE_LOGIN_CANCELLED: { userMessage: 'The Kite login was cancelled.', retryable: true },
  KITE_LOGIN_FAILED: {
    userMessage: 'The Kite login did not complete. Please try again.',
    retryable: true,
  },
  KITE_TOKEN_REJECTED: {
    userMessage:
      'Kite rejected the login. Check that the API secret matches your app, then try again.',
    retryable: false,
  },
  KITE_UNAVAILABLE: {
    userMessage: 'Could not reach Kite. Check your connection and try again.',
    retryable: true,
  },
  KITE_UNEXPECTED: {
    userMessage: 'Kite sent an unexpected answer. Please try again later.',
    retryable: true,
  },
  // Step 4.3 (KITE_INTEGRATION_DESIGN 4.2, 5.4).
  KITE_SESSION_EXPIRED: {
    userMessage: 'Your Kite session has ended. Reconnect to continue.',
    retryable: false,
  },
  KITE_STATE_CONFLICT: {
    userMessage: 'That cannot be done in the current Kite connection state.',
    retryable: false,
  },
  // Step 4.4 - REST client error map (KITE_INTEGRATION_DESIGN 5.4). Kite's own text is never shown.
  KITE_PERMISSION_DENIED: {
    userMessage:
      'Your Kite app may not include market data. Live data needs a Kite Connect (paid) app.',
    retryable: false,
  },
  KITE_BAD_REQUEST: {
    userMessage: 'Something in our request was not accepted by Kite. Please report this.',
    retryable: false,
  },
  KITE_ACCOUNT_PROBLEM: {
    userMessage: 'Kite reported a problem with your account.',
    retryable: false,
  },
  KITE_UPSTREAM_UNAVAILABLE: {
    userMessage: 'Kite is not responding right now. Please try again shortly.',
    retryable: true,
  },
  KITE_DATA_ERROR: { userMessage: 'Kite could not return data right now.', retryable: true },
  KITE_UNKNOWN_ERROR: { userMessage: 'Unexpected error from Kite.', retryable: false },
  KITE_UNEXPECTED_ORDER_ERROR: { userMessage: 'Unexpected response from Kite.', retryable: false },
  KITE_RATE_LIMITED: {
    userMessage: 'Too many requests to Kite - slowing down. Please try again shortly.',
    retryable: true,
  },
  KITE_ENDPOINT_CHANGED: {
    userMessage: 'Kite has changed something; this feature is paused until an update.',
    retryable: false,
  },
  KITE_SERVER_ERROR: { userMessage: 'Kite returned an error.', retryable: false },
  KITE_TIMEOUT: { userMessage: 'Kite took too long to answer.', retryable: true },
  KITE_ABORTED: { userMessage: 'The Kite request was cancelled.', retryable: false },
  KITE_RESPONSE_INVALID: { userMessage: 'Kite sent data we could not read.', retryable: false },
  KITE_DATA_FORMAT_CHANGED: {
    userMessage: "Kite's instrument list format changed. The previous list stays in use.",
    retryable: false,
  },
  KITE_CLIENT_BUSY: {
    userMessage: 'Too many Kite requests are waiting. Please try again in a moment.',
    retryable: true,
  },
  WS_SUBSCRIPTION_LIMIT: {
    userMessage:
      'Too many instruments are selected for live updates. Narrow the selection and try again.',
    retryable: false,
  },
  WS_PACKET_INVALID: {
    userMessage: 'Kite sent live market data in an unexpected format.',
    retryable: false,
  },
  WS_RECONNECT_EXHAUSTED: {
    userMessage: 'Live updates stopped after repeated connection failures. Try again.',
    retryable: true,
  },
} as const satisfies Record<string, { userMessage: string; retryable: boolean }>;

export const APP_ERROR_CODES = Object.keys(CATALOGUE) as (keyof typeof CATALOGUE)[];
export const AppErrorCode = z.enum(APP_ERROR_CODES as [keyof typeof CATALOGUE]);
export type AppErrorCode = z.infer<typeof AppErrorCode>;

/** Extra fields that are safe to log and to send to another context (no secrets, no prices). */
export const SafeDetails = z.record(
  z.string().max(64),
  z.union([z.string().max(300), z.number(), z.boolean(), z.null()]),
);
export type SafeDetails = z.infer<typeof SafeDetails>;

/** Error as it crosses the message bus (API_CONTRACTS 5.1). `cause` never crosses. */
export const AppErrorWire = z.strictObject({
  code: AppErrorCode,
  message: z.string().max(300),
  retryable: z.boolean(),
  details: SafeDetails.optional(),
});
export type AppErrorWire = z.infer<typeof AppErrorWire>;

export interface AppErrorOptions {
  userMessage?: string;
  safeDetails?: SafeDetails;
  cause?: unknown;
  retryable?: boolean;
}

export class AppError extends Error {
  override readonly name = 'AppError';
  readonly code: AppErrorCode;
  readonly userMessage: string;
  readonly safeDetails: SafeDetails;
  readonly retryable: boolean;

  constructor(code: AppErrorCode, options: AppErrorOptions = {}) {
    const entry = CATALOGUE[code];
    const userMessage = options.userMessage ?? entry.userMessage;
    // `message` = code + user text only; the cause's text is never copied into it.
    super(`${code}: ${userMessage}`, options.cause === undefined ? {} : { cause: options.cause });
    this.code = code;
    this.userMessage = userMessage;
    this.safeDetails = cleanDetails(options.safeDetails ?? {});
    this.retryable = options.retryable ?? entry.retryable;
  }

  /** Serialisable form for the message bus. Details are redacted again (defence in depth). */
  toWire(): AppErrorWire {
    const wire: AppErrorWire = {
      code: this.code,
      message: this.userMessage.slice(0, 300),
      retryable: this.retryable,
    };
    if (Object.keys(this.safeDetails).length > 0) wire.details = this.safeDetails;
    return wire;
  }

  /** Rebuilds an AppError received from another context. Unknown shapes become INVALID_MESSAGE. */
  static fromWire(raw: unknown): AppError {
    const parsed = AppErrorWire.safeParse(raw);
    if (!parsed.success) return new AppError('INVALID_MESSAGE');
    const { code, message, retryable, details } = parsed.data;
    return new AppError(code, {
      userMessage: message,
      retryable,
      ...(details === undefined ? {} : { safeDetails: details }),
    });
  }

  /** Wraps anything thrown into an AppError; existing AppErrors pass through unchanged. */
  static from(error: unknown, fallback: AppErrorCode = 'INTERNAL'): AppError {
    if (error instanceof AppError) return error;
    return new AppError(fallback, { cause: error });
  }
}

export function isAppError(error: unknown, code?: AppErrorCode): error is AppError {
  return error instanceof AppError && (code === undefined || error.code === code);
}

function cleanDetails(details: SafeDetails): SafeDetails {
  const redacted = redact(details);
  const parsed = SafeDetails.safeParse(redacted);
  return parsed.success ? parsed.data : {};
}
