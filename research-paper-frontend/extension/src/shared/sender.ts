// Sender validation for chrome.runtime messages (CLAUDE.md F3). There are no
// content scripts and no externally_connectable, so only our own pages can
// message us; this check is defence in depth.
import { chromeRuntime } from '../core/bus/runtime';
import { resolveSenderContext, senderPolicyFor } from '../core/bus/sender';

/** Path of the page that sent a message, or null if it is not one of our pages. */
export function senderPath(sender: chrome.runtime.MessageSender): string | null {
  if (sender.id !== chrome.runtime.id || sender.url === undefined) return null;
  const origin = `chrome-extension://${chrome.runtime.id}/`;
  if (!sender.url.startsWith(origin)) return null;
  return new URL(sender.url).pathname;
}

export function isFromPage(sender: chrome.runtime.MessageSender, pagePath: string): boolean {
  return senderPath(sender) === pagePath;
}

/**
 * True only for the service worker itself: sender URL path = the manifest's service-worker
 * script. Step 2.7 review: the old check (own id + no tab) also accepted the side panel and popup,
 * which have no tab either. Reuses the strict bus check (core/bus/sender.ts).
 */
export function isFromServiceWorker(sender: chrome.runtime.MessageSender): boolean {
  return resolveSenderContext(sender, senderPolicyFor(chromeRuntime())) === 'SERVICE_WORKER';
}
