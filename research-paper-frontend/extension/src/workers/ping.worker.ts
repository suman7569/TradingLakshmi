// Web Worker (Step 2.2): runs off the main thread; later used for tick decoding and
// analytics (CLAUDE.md F2). It has no chrome.* APIs - it only talks to the offscreen page.
import { addHop, PING_VERSION, type PingReply, WorkerPingRequest } from '@ocl/shared';

declare const self: DedicatedWorkerGlobalScope;

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  const parsed = WorkerPingRequest.safeParse(event.data);
  if (!parsed.success) return;
  const reply: PingReply = {
    v: PING_VERSION,
    ok: true,
    id: parsed.data.id,
    hops: addHop(parsed.data.hops, 'worker', Date.now()),
  };
  self.postMessage(reply);
});
