import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import type { ConsoleProblem } from './fixtures';

interface TargetInfo {
  targetId: string;
  type: string;
  url: string;
}
interface Wrapped {
  sessionId: string;
  message: string;
}

/**
 * Attaches (via the DevTools protocol of an extension page) to extension contexts that
 * Playwright does not expose as pages - the offscreen document and dedicated workers -
 * and reports their console errors/warnings and uncaught exceptions. Runtime.enable and
 * Log.enable replay messages logged before we attached.
 */
export class HiddenContextWatcher {
  readonly problems: ConsoleProblem[] = [];
  private readonly sessions = new Map<string, string>();
  private nextId = 1;
  private constructor(private readonly cdp: CDPSession) {}

  static async start(
    context: BrowserContext,
    page: Page,
    settleMs = 500,
  ): Promise<HiddenContextWatcher> {
    const watcher = new HiddenContextWatcher(await context.newCDPSession(page));
    watcher.cdp.on('Target.receivedMessageFromTarget', (event: Wrapped) => {
      watcher.onMessage(event);
    });
    const { targetInfos } = (await watcher.cdp.send('Target.getTargets')) as {
      targetInfos: TargetInfo[];
    };
    for (const t of targetInfos) {
      const hidden = t.type === 'background_page' || t.type === 'worker';
      if (!hidden) continue;
      const { sessionId } = await watcher.cdp.send('Target.attachToTarget', {
        targetId: t.targetId,
        flatten: false,
      });
      watcher.sessions.set(sessionId, `${t.type} ${t.url || '(dedicated worker)'}`);
      await watcher.send(sessionId, 'Runtime.enable');
      await watcher.send(sessionId, 'Log.enable');
    }
    await new Promise((r) => setTimeout(r, settleMs));
    return watcher;
  }

  get attachedTargets(): string[] {
    return [...this.sessions.values()];
  }

  /** Evaluates an expression in an attached hidden context (used by the control test). */
  async evaluate(matchType: string, expression: string): Promise<void> {
    const entry = [...this.sessions.entries()].find(([, label]) => label.startsWith(matchType));
    if (entry === undefined) throw new Error(`no attached ${matchType}`);
    await this.send(entry[0], 'Runtime.evaluate', { expression });
    await new Promise((r) => setTimeout(r, 300));
  }

  private async send(sessionId: string, method: string, params: object = {}): Promise<void> {
    const message = JSON.stringify({ id: this.nextId++, method, params });
    await this.cdp.send('Target.sendMessageToTarget', { sessionId, message });
  }

  private onMessage(event: Wrapped): void {
    const source = this.sessions.get(event.sessionId) ?? 'unknown';
    const msg = JSON.parse(event.message) as {
      method?: string;
      params?: {
        type?: string;
        args?: { value?: unknown; description?: string }[];
        exceptionDetails?: { text?: string; exception?: { description?: string } };
        entry?: { level?: string; text?: string };
      };
    };
    const p = msg.params;
    if (
      msg.method === 'Runtime.consoleAPICalled' &&
      (p?.type === 'error' || p?.type === 'warning')
    ) {
      const text = (p.args ?? [])
        .map((a) =>
          typeof a.value === 'string' ? a.value : (a.description ?? JSON.stringify(a.value)),
        )
        .join(' ');
      this.problems.push({ source, text });
    } else if (msg.method === 'Runtime.exceptionThrown') {
      this.problems.push({
        source,
        text:
          p?.exceptionDetails?.exception?.description ?? p?.exceptionDetails?.text ?? 'exception',
      });
    } else if (
      msg.method === 'Log.entryAdded' &&
      (p?.entry?.level === 'error' || p?.entry?.level === 'warning')
    ) {
      this.problems.push({ source, text: p.entry.text ?? '' });
    }
  }
}
