// The small slice of chrome.runtime the bus needs. Production passes chrome.runtime;
// unit tests pass the in-memory fake (extension/test/fakes/chrome.fake.ts).

/** What Chrome tells a receiver about who sent a message (chrome.runtime.MessageSender). */
export interface SenderLike {
  id?: string | undefined;
  url?: string | undefined;
  origin?: string | undefined;
  tab?: unknown;
}

export type MessageListener = (
  message: unknown,
  sender: SenderLike,
  sendResponse: (response?: unknown) => void,
) => boolean | undefined;

export interface RuntimeLike {
  readonly id: string;
  sendMessage(message: unknown): Promise<unknown>;
  /** Missing in offscreen documents (reduced chrome.runtime) - callers must handle that. */
  getManifest?: () => { background?: { service_worker?: string } | Record<string, unknown> };
  onMessage: {
    addListener(listener: MessageListener): void;
    removeListener(listener: MessageListener): void;
  };
}

/** chrome.runtime as RuntimeLike (only call inside the extension). */
export function chromeRuntime(): RuntimeLike {
  return chrome.runtime as unknown as RuntimeLike;
}
