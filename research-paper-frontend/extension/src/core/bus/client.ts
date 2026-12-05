// Bus sender (CLAUDE.md F3): typed request/response with a timeout per message type.
// Every failure reaches the caller as an AppError (the "AppError channel"):
//   FORBIDDEN_SENDER  this context may not send the message (checked locally first)
//   INVALID_MESSAGE   payload fails its schema, or the reply is malformed / for another id
//   MESSAGE_TIMEOUT   no reply within the message's timeout
//   NO_RECEIVER       no context is listening (e.g. offscreen document not created yet)
//   <any code>        the receiver's AppError, rebuilt from the wire
import {
  AppError,
  BUS_VERSION,
  type BusContext,
  type Logger,
  type PayloadIn,
  type Registry,
  type RequestEnvelope,
  ResponseEnvelope,
  type ResponseOut,
} from '@ocl/shared';
import { withTimeout } from '../../shared/withTimeout';
import type { RuntimeLike } from './runtime';

export interface BusClientOptions<R extends Registry> {
  registry: R;
  self: BusContext;
  runtime: RuntimeLike;
  logger: Logger;
  newId?: () => string;
}

export interface RequestOptions {
  /** Overrides the message's default timeout (e.g. a slow device for PBKDF2). */
  timeoutMs?: number;
}

export interface BusClient<R extends Registry> {
  request<K extends keyof R & string>(
    type: K,
    payload: PayloadIn<R[K]>,
    options?: RequestOptions,
  ): Promise<ResponseOut<R[K]>>;
}

const NO_RECEIVER_TEXT = /receiving end does not exist|could not establish connection/i;

export function createBusClient<R extends Registry>(options: BusClientOptions<R>): BusClient<R> {
  const { registry, self, runtime, logger } = options;
  const newId = options.newId ?? (() => crypto.randomUUID());

  return {
    async request(type, payload, requestOptions = {}) {
      const def = Object.hasOwn(registry, type) ? registry[type] : undefined;
      if (def === undefined) throw new AppError('INVALID_MESSAGE', { safeDetails: { type } });
      if (!def.from.includes(self)) {
        throw new AppError('FORBIDDEN_SENDER', { safeDetails: { type, from: self } });
      }
      const parsedPayload = def.payload.safeParse(payload);
      if (!parsedPayload.success) {
        throw new AppError('INVALID_MESSAGE', { safeDetails: { type, side: 'request' } });
      }
      const envelope: RequestEnvelope = {
        v: BUS_VERSION,
        id: newId(),
        type,
        payload: parsedPayload.data,
      };
      const timeoutMs = requestOptions.timeoutMs ?? def.timeoutMs;

      let raw: unknown;
      try {
        raw = await withTimeout(
          runtime.sendMessage(envelope),
          timeoutMs,
          type,
          () => new AppError('MESSAGE_TIMEOUT', { safeDetails: { type, timeoutMs } }),
        );
      } catch (error: unknown) {
        if (error instanceof AppError) throw error;
        const text = error instanceof Error ? error.message : String(error);
        if (NO_RECEIVER_TEXT.test(text)) {
          throw new AppError('NO_RECEIVER', { safeDetails: { type }, cause: error });
        }
        logger.error('bus: sendMessage failed', {
          type,
          error: def.sensitive ? '[REDACTED]' : error,
        });
        throw new AppError('INTERNAL', { safeDetails: { type }, cause: error });
      }
      if (raw === undefined) throw new AppError('NO_RECEIVER', { safeDetails: { type } });

      const reply = ResponseEnvelope.safeParse(raw);
      if (!reply.success || reply.data.id !== envelope.id) {
        logger.warn('bus: malformed reply', { type });
        throw new AppError('INVALID_MESSAGE', { safeDetails: { type, side: 'response' } });
      }
      if (!reply.data.ok) throw AppError.fromWire(reply.data.error);
      const data = def.response.safeParse(reply.data.data);
      if (!data.success) {
        logger.warn('bus: reply data fails schema', { type });
        throw new AppError('INVALID_MESSAGE', { safeDetails: { type, side: 'response' } });
      }
      return data.data as ResponseOut<R[typeof type]>;
    },
  };
}
