// Message-bus contracts (Step 2.3, CLAUDE.md F3, API_CONTRACTS 5.1). Pure types + zod;
// the chrome.runtime transport lives in extension/src/core/bus.
//
// Spring analogy: a message definition is like a @RequestMapping + request/response DTOs
// with @Valid, plus a @PreAuthorize("caller is one of ...") rule and a timeout.
import { z } from 'zod';
import { AppErrorWire } from '../errors/appError';

export const BUS_VERSION = 1 as const;

/** Extension contexts that can send/receive bus messages (API_CONTRACTS 5.1 context codes). */
export const BusContext = z.enum(['SIDE_PANEL', 'POPUP', 'OPTIONS', 'SERVICE_WORKER', 'OFFSCREEN']);
export type BusContext = z.infer<typeof BusContext>;

/** `vault.unlock`, `kite.login.prepare`, ... */
export const MessageTypeName = z
  .string()
  .max(64)
  .regex(/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/);

export const RequestEnvelope = z.strictObject({
  v: z.literal(BUS_VERSION),
  id: z.uuid(),
  type: MessageTypeName,
  payload: z.unknown(),
});
export type RequestEnvelope = z.infer<typeof RequestEnvelope>;

/** Response id is echoed back; it may be '' when the request had no usable id. */
const ResponseId = z.string().max(64);

export const ResponseEnvelope = z.discriminatedUnion('ok', [
  z.strictObject({
    v: z.literal(BUS_VERSION),
    id: ResponseId,
    ok: z.literal(true),
    data: z.unknown(),
  }),
  z.strictObject({
    v: z.literal(BUS_VERSION),
    id: ResponseId,
    ok: z.literal(false),
    error: AppErrorWire,
  }),
]);
export type ResponseEnvelope = z.infer<typeof ResponseEnvelope>;

export interface MessageDef<
  TType extends string = string,
  TPayload extends z.ZodType = z.ZodType,
  TResponse extends z.ZodType = z.ZodType,
  TTo extends BusContext = BusContext,
> {
  readonly type: TType;
  /** Use z.strictObject so unknown keys are rejected (F1). */
  readonly payload: TPayload;
  readonly response: TResponse;
  /** Contexts allowed to send this message (checked by the receiver). */
  readonly from: readonly BusContext[];
  /** The single context that answers it. */
  readonly to: TTo;
  readonly timeoutMs: number;
  /** Payload/response contain secrets: never logged, not even redacted. */
  readonly sensitive: boolean;
}

export type AnyMessageDef = MessageDef;
export type Registry = Readonly<Record<string, AnyMessageDef>>;

export type PayloadIn<D extends AnyMessageDef> = z.input<D['payload']>;
export type PayloadOut<D extends AnyMessageDef> = z.output<D['payload']>;
export type ResponseIn<D extends AnyMessageDef> = z.input<D['response']>;
export type ResponseOut<D extends AnyMessageDef> = z.output<D['response']>;

export function defineMessage<
  T extends string,
  P extends z.ZodType,
  R extends z.ZodType,
  To extends BusContext = BusContext,
>(def: MessageDef<T, P, R, To>): MessageDef<T, P, R, To> {
  if (!MessageTypeName.safeParse(def.type).success) {
    throw new Error(`Invalid message type name: ${def.type}`);
  }
  if (!Number.isInteger(def.timeoutMs) || def.timeoutMs <= 0 || def.timeoutMs > 600_000) {
    throw new Error(`Invalid timeout for ${def.type}`);
  }
  if (def.from.length === 0) throw new Error(`No allowed senders for ${def.type}`);
  return Object.freeze({ ...def, from: Object.freeze([...def.from]) });
}

/** Builds a registry and checks that every key equals its definition's `type`. */
export function defineRegistry<R extends Record<string, AnyMessageDef>>(registry: R): Readonly<R> {
  for (const [key, def] of Object.entries(registry)) {
    if (key !== def.type) throw new Error(`Registry key ${key} does not match type ${def.type}`);
  }
  return Object.freeze(registry);
}
