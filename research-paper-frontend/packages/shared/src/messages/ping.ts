// Typed ping round-trip (Step 2.2): side panel -> service worker -> offscreen -> worker -> back.
// Every message crossing a context boundary is parsed with these schemas (CLAUDE.md F1, F3).
import { z } from 'zod';

export const PING_VERSION = 1 as const;

/** The extension contexts that take part in the ping. */
export const ContextName = z.enum(['sidepanel', 'service-worker', 'offscreen', 'worker']);
export type ContextName = z.infer<typeof ContextName>;

/** One hop: which context handled the ping and when (epoch ms). */
export const Hop = z.object({ context: ContextName, at: z.number().int().nonnegative() }).strict();
export type Hop = z.infer<typeof Hop>;

const Id = z.uuid();

/** Side panel -> service worker. */
export const PingRequest = z
  .object({
    v: z.literal(PING_VERSION),
    type: z.literal('ping'),
    id: Id,
    hops: z.array(Hop).max(8),
  })
  .strict();
export type PingRequest = z.infer<typeof PingRequest>;

/** Service worker -> offscreen document. */
export const OffscreenPingRequest = z
  .object({
    v: z.literal(PING_VERSION),
    type: z.literal('ping.offscreen'),
    target: z.literal('offscreen'),
    id: Id,
    hops: z.array(Hop).max(8),
  })
  .strict();
export type OffscreenPingRequest = z.infer<typeof OffscreenPingRequest>;

/** Offscreen document -> Web Worker (postMessage). */
export const WorkerPingRequest = z
  .object({
    v: z.literal(PING_VERSION),
    type: z.literal('ping.worker'),
    id: Id,
    hops: z.array(Hop).max(8),
  })
  .strict();
export type WorkerPingRequest = z.infer<typeof WorkerPingRequest>;

/** Reply on every leg (worker -> offscreen -> service worker -> side panel). */
export const PingReply = z.discriminatedUnion('ok', [
  z
    .object({ v: z.literal(PING_VERSION), ok: z.literal(true), id: Id, hops: z.array(Hop).max(8) })
    .strict(),
  z
    .object({
      v: z.literal(PING_VERSION),
      ok: z.literal(false),
      id: Id,
      error: z.object({ code: z.string().max(64), message: z.string().max(300) }).strict(),
    })
    .strict(),
]);
export type PingReply = z.infer<typeof PingReply>;

/** Appends this context's hop with a clock value supplied by the caller (keeps the function pure). */
export function addHop(hops: readonly Hop[], context: ContextName, at: number): Hop[] {
  return [...hops, { context, at }];
}

/** Offscreen document -> service worker, sent once its message listener is registered. */
export const OffscreenReady = z
  .object({ v: z.literal(PING_VERSION), type: z.literal('offscreen.ready') })
  .strict();
export type OffscreenReady = z.infer<typeof OffscreenReady>;
