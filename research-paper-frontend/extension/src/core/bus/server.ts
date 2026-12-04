// Bus receiver (CLAUDE.md F3). One server per context; it answers only the message
// types whose definition says `to: <this context>` and ignores everything else, because
// chrome.runtime.sendMessage is delivered to every extension context at once.
//
// Order of checks for a message this context owns:
//   1. sender context (resolveSenderContext) must be in `from`   -> FORBIDDEN_SENDER
//   2. envelope {v, id, type, payload} must parse                -> INVALID_MESSAGE
//   3. payload must parse with the message's zod schema          -> INVALID_MESSAGE
//   4. handler runs; thrown errors become AppError on the wire   -> AppError / INTERNAL
//   5. handler result must parse with the response schema        -> INTERNAL
// Sender comes first so a spoofed sender learns nothing about payload rules.
import {
  AppError,
  type AnyMessageDef,
  BUS_VERSION,
  type BusContext,
  type Logger,
  type PayloadOut,
  type Registry,
  RequestEnvelope,
  type ResponseEnvelope,
  type ResponseIn,
} from '@ocl/shared';
import type { MessageListener, RuntimeLike } from './runtime';
import { resolveSenderContext, type SenderPolicy, senderPolicyFor } from './sender';

export interface HandlerContext {
  sender: BusContext;
  id: string;
}

export type Handler<D extends AnyMessageDef> = (
  payload: PayloadOut<D>,
  ctx: HandlerContext,
) => Promise<ResponseIn<D>> | ResponseIn<D>;

/** Message types of `R` that `C` answers. */
export type OwnedBy<R extends Registry, C extends BusContext> = {
  [K in keyof R]: R[K]['to'] extends C ? K : never;
}[keyof R] &
  string;

export type Handlers<R extends Registry, C extends BusContext> = {
  [K in OwnedBy<R, C>]: Handler<R[K]>;
};

export interface BusServerOptions<R extends Registry, C extends BusContext> {
  registry: R;
  self: C;
  runtime: RuntimeLike;
  handlers: Handlers<R, C>;
  logger: Logger;
  /** Override for tests; defaults to the policy derived from the runtime. */
  policy?: SenderPolicy;
}

export interface BusServer {
  /** Removes the listener (tests, hot reload). */
  stop(): void;
}

export function createBusServer<R extends Registry, C extends BusContext>(
  options: BusServerOptions<R, C>,
): BusServer {
  const { registry, self, runtime, logger } = options;
  const policy = options.policy ?? senderPolicyFor(runtime);
  const handlers = options.handlers as Record<string, Handler<AnyMessageDef> | undefined>;

  // Programming error if a message this context owns has no handler: fail at start-up.
  for (const def of Object.values(registry)) {
    if (def.to === self && typeof handlers[def.type] !== 'function') {
      throw new Error(`No handler for ${def.type} in ${self}`);
    }
  }

  const listener: MessageListener = (message, sender, sendResponse) => {
    if (typeof message !== 'object' || message === null) return false;
    const rawType = (message as { type?: unknown }).type;
    if (typeof rawType !== 'string' || !Object.hasOwn(registry, rawType)) return false;
    const def = registry[rawType];
    if (def?.to !== self) return false; // another context owns it
    const handler = handlers[def.type];
    if (handler === undefined) return false;

    const rawId = (message as { id?: unknown }).id;
    const id = typeof rawId === 'string' ? rawId.slice(0, 64) : '';
    const fail = (error: AppError): void => {
      const reply: ResponseEnvelope = { v: BUS_VERSION, id, ok: false, error: error.toWire() };
      sendResponse(reply);
    };

    const from = resolveSenderContext(sender, policy);
    if (from === null || !def.from.includes(from)) {
      logger.warn('bus: message refused (sender)', { type: def.type, from: from ?? 'unknown' });
      fail(new AppError('FORBIDDEN_SENDER', { safeDetails: { type: def.type } }));
      return false;
    }

    const envelope = RequestEnvelope.safeParse(message);
    if (!envelope.success) {
      logger.warn('bus: invalid envelope', { type: def.type, issues: issuePaths(envelope.error) });
      fail(new AppError('INVALID_MESSAGE', { safeDetails: { type: def.type } }));
      return false;
    }
    const payload = def.payload.safeParse(envelope.data.payload);
    if (!payload.success) {
      // Only paths and codes are logged, never the values (they may be secrets).
      logger.warn('bus: invalid payload', { type: def.type, issues: issuePaths(payload.error) });
      fail(new AppError('INVALID_MESSAGE', { safeDetails: { type: def.type } }));
      return false;
    }

    Promise.resolve()
      .then(() => handler(payload.data, { sender: from, id }))
      .then(
        (result: unknown) => {
          const out = def.response.safeParse(result);
          if (!out.success) {
            logger.error('bus: handler returned an invalid response', {
              type: def.type,
              issues: issuePaths(out.error),
            });
            fail(new AppError('INTERNAL', { safeDetails: { type: def.type } }));
            return;
          }
          const reply: ResponseEnvelope = { v: BUS_VERSION, id, ok: true, data: out.data };
          sendResponse(reply);
        },
        (error: unknown) => {
          const appError = AppError.from(error);
          if (appError.code === 'INTERNAL') {
            logger.error('bus: handler failed', {
              type: def.type,
              error: def.sensitive ? appError.code : appError,
            });
          }
          fail(appError);
        },
      );
    return true; // async reply
  };

  runtime.onMessage.addListener(listener);
  return {
    stop: () => {
      runtime.onMessage.removeListener(listener);
    },
  };
}

function issuePaths(error: { issues: readonly { path: readonly PropertyKey[]; code: string }[] }) {
  return error.issues
    .slice(0, 10)
    .map((issue) => `${issue.path.map(String).join('.') || '(root)'}:${issue.code}`);
}
