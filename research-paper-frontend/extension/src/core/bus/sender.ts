// Sender validation for the message bus (CLAUDE.md F3, API_CONTRACTS 5.1).
//
// A receiver never trusts what a message says about itself. It works out the sending
// context from what Chrome reports (sender.id, sender.url, sender.origin):
//   1. sender.id must be our own extension id;
//   2. sender.url (and sender.origin, when Chrome supplies it) must be our own
//      chrome-extension:// origin - a web page or another extension fails here;
//   3. the URL path decides the context (side panel page -> SIDE_PANEL, ...).
// There are no content scripts (ADR-008) and no externally_connectable, so no outside
// sender should exist at all; this is defence in depth.
import type { BusContext } from '@ocl/shared';
import type { RuntimeLike, SenderLike } from './runtime';

/** Page paths produced by the build (Step 2.2 layout). */
export const PAGE_CONTEXTS: Readonly<Record<string, BusContext>> = Object.freeze({
  '/src/sidepanel/index.html': 'SIDE_PANEL',
  '/src/popup/index.html': 'POPUP',
  '/src/options/index.html': 'OPTIONS',
  '/src/offscreen/index.html': 'OFFSCREEN',
});

export interface SenderPolicy {
  extensionId: string;
  /** Path of the service-worker script, e.g. '/service-worker-loader.js'. */
  serviceWorkerPath: string | null;
  pages: Readonly<Record<string, BusContext>>;
}

/**
 * Service-worker script written by the build (CRXJS). Used where chrome.runtime.getManifest()
 * does not exist (offscreen documents - found in Step 2.7). The e2e manifest test asserts the
 * built manifest uses exactly this name, so the fallback cannot drift.
 */
export const SERVICE_WORKER_SCRIPT = 'service-worker-loader.js';

export function senderPolicyFor(runtime: RuntimeLike): SenderPolicy {
  const manifest = typeof runtime.getManifest === 'function' ? runtime.getManifest() : undefined;
  const background = manifest?.background as { service_worker?: unknown } | undefined;
  const sw = manifest === undefined ? SERVICE_WORKER_SCRIPT : background?.service_worker;
  return {
    extensionId: runtime.id,
    serviceWorkerPath: typeof sw === 'string' ? `/${sw.replace(/^\/+/, '')}` : null,
    pages: PAGE_CONTEXTS,
  };
}

/** The context that sent a message, or null if it is not one of our own contexts. */
export function resolveSenderContext(sender: SenderLike, policy: SenderPolicy): BusContext | null {
  if (typeof sender.id !== 'string' || sender.id !== policy.extensionId) return null;
  if (typeof sender.url !== 'string') return null;
  const ownOrigin = `chrome-extension://${policy.extensionId}`;
  if (sender.origin !== undefined && sender.origin !== ownOrigin) return null;
  let url: URL;
  try {
    url = new URL(sender.url);
  } catch {
    return null;
  }
  if (url.protocol !== 'chrome-extension:' || url.host !== policy.extensionId) return null;
  if (url.username !== '' || url.password !== '') return null;
  if (policy.serviceWorkerPath !== null && url.pathname === policy.serviceWorkerPath) {
    return 'SERVICE_WORKER';
  }
  return Object.hasOwn(policy.pages, url.pathname) ? (policy.pages[url.pathname] ?? null) : null;
}
