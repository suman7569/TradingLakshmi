import { PING_VERSION, PingReply, type PingRequest } from '@ocl/shared';
import { useCallback, useState } from 'react';
import { withTimeout } from './withTimeout';

export type PingState =
  | { status: 'idle' }
  | { status: 'pending' }
  | { status: 'ok'; reply: Extract<PingReply, { ok: true }>; roundTripMs: number }
  | { status: 'error'; message: string };

const PING_TIMEOUT_MS = 5000;

/** Sends a typed ping from the side panel through the service worker, offscreen document and worker. */
export function usePing(): { state: PingState; ping: () => void } {
  const [state, setState] = useState<PingState>({ status: 'idle' });
  const ping = useCallback(() => {
    const startedAt = Date.now();
    const request: PingRequest = {
      v: PING_VERSION,
      type: 'ping',
      id: crypto.randomUUID(),
      hops: [{ context: 'sidepanel', at: startedAt }],
    };
    setState({ status: 'pending' });
    withTimeout(chrome.runtime.sendMessage(request), PING_TIMEOUT_MS, 'ping')
      .then((raw: unknown) => {
        const reply = PingReply.parse(raw);
        if (reply.ok) setState({ status: 'ok', reply, roundTripMs: Date.now() - startedAt });
        else setState({ status: 'error', message: `${reply.error.code}: ${reply.error.message}` });
      })
      .catch((error: unknown) => {
        setState({
          status: 'error',
          message: error instanceof Error ? error.message : 'unknown error',
        });
      });
  }, []);
  return { state, ping };
}
