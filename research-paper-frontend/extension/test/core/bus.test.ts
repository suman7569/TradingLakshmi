// T-OPS-02-FU / F3: typed message bus - validation, sender checks, timeouts, AppError channel.
import { AppError, defineMessage, defineRegistry, isAppError } from '@ocl/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createBusClient } from '../../src/core/bus/client';
import { createBusServer, type BusServer } from '../../src/core/bus/server';
import { FAKE_EXTENSION_ID, FakeExtension, PAGES } from '../fakes/chrome.fake';
import { captureLogger } from '../fakes/logger.fake';

const registry = defineRegistry({
  'test.echo': defineMessage({
    type: 'test.echo',
    payload: z.strictObject({ text: z.string().max(20) }),
    response: z.strictObject({ text: z.string(), sender: z.string() }),
    from: ['SIDE_PANEL', 'POPUP'],
    to: 'SERVICE_WORKER',
    timeoutMs: 200,
    sensitive: false,
  }),
  'test.slow': defineMessage({
    type: 'test.slow',
    payload: z.strictObject({}),
    response: z.strictObject({ ok: z.literal(true) }),
    from: ['SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 50,
    sensitive: false,
  }),
  'test.fail': defineMessage({
    type: 'test.fail',
    payload: z.strictObject({ mode: z.enum(['app', 'crash', 'badResponse']) }),
    response: z.strictObject({ ok: z.literal(true) }),
    from: ['SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 200,
    sensitive: false,
  }),
  'test.secret': defineMessage({
    type: 'test.secret',
    payload: z.strictObject({ passphrase: z.string() }),
    response: z.strictObject({ ok: z.literal(true) }),
    from: ['SIDE_PANEL'],
    to: 'SERVICE_WORKER',
    timeoutMs: 200,
    sensitive: true,
  }),
  'test.offscreenOnly': defineMessage({
    type: 'test.offscreenOnly',
    payload: z.strictObject({}),
    response: z.strictObject({ ok: z.literal(true) }),
    from: ['SERVICE_WORKER'],
    to: 'OFFSCREEN',
    timeoutMs: 200,
    sensitive: false,
  }),
});

const OWN_ORIGIN = `chrome-extension://${FAKE_EXTENSION_ID}`;

let servers: BusServer[] = [];
afterEach(() => {
  servers.forEach((s) => {
    s.stop();
  });
  servers = [];
});

function setup() {
  const ext = new FakeExtension();
  const log = captureLogger();
  const swRuntime = ext.runtime(PAGES.SERVICE_WORKER);
  const handled: string[] = [];
  const server = createBusServer({
    registry,
    self: 'SERVICE_WORKER',
    runtime: swRuntime,
    logger: log.logger,
    handlers: {
      'test.echo': (p, ctx) => {
        handled.push('test.echo');
        return { text: p.text, sender: ctx.sender };
      },
      'test.slow': () => new Promise<{ ok: true }>(() => undefined), // never answers
      'test.fail': (p) => {
        if (p.mode === 'app') throw new AppError('VAULT_LOCKED', { safeDetails: { slot: 'kite' } });
        if (p.mode === 'crash') throw new TypeError('internal detail with apiKey=abc123');
        return { ok: 'nope' } as unknown as { ok: true };
      },
      'test.secret': () => {
        throw new TypeError('crash while handling secret');
      },
    },
  });
  servers.push(server);
  const client = (path: string, self: 'SIDE_PANEL' | 'POPUP' | 'OPTIONS' | 'OFFSCREEN') =>
    createBusClient({ registry, self, runtime: ext.runtime(path), logger: log.logger });
  return { ext, log, handled, client };
}

async function expectAppError(promise: Promise<unknown>, code: string): Promise<AppError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(isAppError(error), String(error)).toBe(true);
    expect((error as AppError).code).toBe(code);
    return error as AppError;
  }
  throw new Error(`expected AppError ${code}, but the promise resolved`);
}

describe('bus request/response', () => {
  it('delivers a typed request and returns the typed, validated response', async () => {
    const { client } = setup();
    const result = await client(PAGES.SIDE_PANEL, 'SIDE_PANEL').request('test.echo', {
      text: 'hi',
    });
    expect(result).toEqual({ text: 'hi', sender: 'SIDE_PANEL' });
  });

  it('reports the real sender context to the handler (popup)', async () => {
    const { client } = setup();
    const result = await client(PAGES.POPUP, 'POPUP').request('test.echo', { text: 'x' });
    expect(result.sender).toBe('POPUP');
  });

  it('times out with MESSAGE_TIMEOUT using the per-message timeout', async () => {
    const { client } = setup();
    const error = await expectAppError(
      client(PAGES.SIDE_PANEL, 'SIDE_PANEL').request('test.slow', {}),
      'MESSAGE_TIMEOUT',
    );
    expect(error.retryable).toBe(true);
    expect(error.safeDetails).toEqual({ type: 'test.slow', timeoutMs: 50 });
  });

  it('honours a per-call timeout override', async () => {
    const { client } = setup();
    const error = await expectAppError(
      client(PAGES.SIDE_PANEL, 'SIDE_PANEL').request('test.slow', {}, { timeoutMs: 10 }),
      'MESSAGE_TIMEOUT',
    );
    expect(error.safeDetails).toEqual({ type: 'test.slow', timeoutMs: 10 });
  });

  it('returns NO_RECEIVER when no context listens (e.g. offscreen document not created)', async () => {
    const lonely = new FakeExtension();
    const swClient = createBusClient({
      registry,
      self: 'SERVICE_WORKER',
      runtime: lonely.runtime(PAGES.SERVICE_WORKER),
      logger: captureLogger().logger,
    });
    const error = await expectAppError(swClient.request('test.offscreenOnly', {}), 'NO_RECEIVER');
    expect(error.retryable).toBe(true);
  });

  it('returns NO_RECEIVER when listeners exist but none owns the message', async () => {
    const ext2 = new FakeExtension();
    ext2.runtime(PAGES.SIDE_PANEL).onMessage.addListener(() => false);
    const swClient = createBusClient({
      registry,
      self: 'SERVICE_WORKER',
      runtime: ext2.runtime(PAGES.SERVICE_WORKER),
      logger: captureLogger().logger,
    });
    await expectAppError(swClient.request('test.offscreenOnly', {}), 'NO_RECEIVER');
  });
});

describe('AppError channel', () => {
  it("re-throws the receiver's AppError with code and safe details", async () => {
    const { client } = setup();
    const error = await expectAppError(
      client(PAGES.SIDE_PANEL, 'SIDE_PANEL').request('test.fail', { mode: 'app' }),
      'VAULT_LOCKED',
    );
    expect(error.safeDetails).toEqual({ slot: 'kite' });
  });

  it('turns an unexpected handler crash into INTERNAL without leaking its message', async () => {
    const { client, log } = setup();
    const error = await expectAppError(
      client(PAGES.SIDE_PANEL, 'SIDE_PANEL').request('test.fail', { mode: 'crash' }),
      'INTERNAL',
    );
    expect(JSON.stringify(error.toWire())).not.toContain('internal detail');
    expect(log.text()).not.toContain('abc123'); // logged, but redacted
    expect(log.text()).toContain('handler failed');
  });

  it('refuses to send a handler result that fails the response schema (INTERNAL)', async () => {
    const { client } = setup();
    await expectAppError(
      client(PAGES.SIDE_PANEL, 'SIDE_PANEL').request('test.fail', { mode: 'badResponse' }),
      'INTERNAL',
    );
  });

  it('never logs details of a sensitive message', async () => {
    const { client, log } = setup();
    await expectAppError(
      client(PAGES.SIDE_PANEL, 'SIDE_PANEL').request('test.secret', { passphrase: 'pp-123' }),
      'INTERNAL',
    );
    expect(log.text()).not.toContain('pp-123');
    expect(log.text()).not.toContain('crash while handling secret');
  });

  it('redacts transport errors for sensitive requests', async () => {
    const ext = new FakeExtension();
    const log = captureLogger();
    const baseRuntime = ext.runtime(PAGES.SIDE_PANEL);
    const runtime = {
      ...baseRuntime,
      sendMessage: () => Promise.reject(new Error('transport echoed pp-secret-123')),
    };
    const client = createBusClient({
      registry,
      self: 'SIDE_PANEL',
      runtime,
      logger: log.logger,
    });

    await expectAppError(
      client.request('test.secret', { passphrase: 'pp-secret-123' }),
      'INTERNAL',
    );
    expect(log.text()).not.toContain('pp-secret-123');
    expect(log.text()).toContain('[REDACTED]');
  });
});

describe('malformed messages', () => {
  it('client refuses an invalid payload before sending (INVALID_MESSAGE)', async () => {
    const { client, handled } = setup();
    await expectAppError(
      client(PAGES.SIDE_PANEL, 'SIDE_PANEL').request('test.echo', {
        text: 'x'.repeat(50),
      }),
      'INVALID_MESSAGE',
    );
    expect(handled).toEqual([]);
  });

  const sidePanelSender = {
    id: FAKE_EXTENSION_ID,
    url: `${OWN_ORIGIN}${PAGES.SIDE_PANEL}`,
    origin: OWN_ORIGIN,
  };
  const validId = '0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8';

  it.each([
    [
      'unknown payload key',
      { v: 1, id: validId, type: 'test.echo', payload: { text: 'a', extra: 1 } },
    ],
    ['wrong payload type', { v: 1, id: validId, type: 'test.echo', payload: { text: 42 } }],
    ['missing payload', { v: 1, id: validId, type: 'test.echo' }],
    ['bad id', { v: 1, id: 'not-a-uuid', type: 'test.echo', payload: { text: 'a' } }],
    ['wrong version', { v: 2, id: validId, type: 'test.echo', payload: { text: 'a' } }],
    [
      'extra envelope key',
      { v: 1, id: validId, type: 'test.echo', payload: { text: 'a' }, admin: true },
    ],
  ])(
    'server rejects %s with INVALID_MESSAGE and never calls the handler',
    async (_name, message) => {
      const { ext, handled, log } = setup();
      const reply = (await ext.deliver(message, sidePanelSender)) as Record<string, unknown>;
      expect(reply).toMatchObject({ v: 1, ok: false, error: { code: 'INVALID_MESSAGE' } });
      expect(handled).toEqual([]);
      expect(log.text()).toContain('bus: invalid');
    },
  );

  it('ignores messages that are not bus messages for this context (no reply)', async () => {
    const { ext } = setup();
    for (const message of [null, 'string', 42, {}, { type: 'unknown.type' }, { type: 7 }]) {
      expect(await ext.deliver(message, sidePanelSender)).toBeUndefined();
    }
  });

  it('client rejects a malformed reply or a reply for another request id', async () => {
    const ext = new FakeExtension();
    const sw = ext.runtime(PAGES.SERVICE_WORKER);
    let replyWith: unknown = null;
    sw.onMessage.addListener((_m, _s, sendResponse) => {
      sendResponse(replyWith);
      return false;
    });
    const client = createBusClient({
      registry,
      self: 'SIDE_PANEL',
      runtime: ext.runtime(PAGES.SIDE_PANEL),
      logger: captureLogger().logger,
      newId: () => validId,
    });
    replyWith = { v: 1, id: validId, ok: true, data: { text: 1 } };
    await expectAppError(client.request('test.echo', { text: 'a' }), 'INVALID_MESSAGE');
    replyWith = {
      v: 1,
      id: '11111111-1111-4111-8111-111111111111',
      ok: true,
      data: { text: 'a', sender: 'SIDE_PANEL' },
    };
    await expectAppError(client.request('test.echo', { text: 'a' }), 'INVALID_MESSAGE');
    replyWith = 'garbage';
    await expectAppError(client.request('test.echo', { text: 'a' }), 'INVALID_MESSAGE');
    replyWith = {
      v: 1,
      id: validId,
      ok: false,
      error: { code: 'NOT_A_CODE', message: 'x', retryable: false },
    };
    await expectAppError(client.request('test.echo', { text: 'a' }), 'INVALID_MESSAGE');
  });
});

describe('spoofed senders', () => {
  const message = {
    v: 1,
    id: '0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8',
    type: 'test.echo',
    payload: { text: 'a' },
  };

  it.each([
    [
      'another extension id',
      {
        id: 'abcdefghijklmnopabcdefghijklmnop',
        url: `chrome-extension://abcdefghijklmnopabcdefghijklmnop${PAGES.SIDE_PANEL}`,
      },
    ],
    [
      'own id but a web page url (content-script style)',
      { id: FAKE_EXTENSION_ID, url: 'https://kite.zerodha.com/dashboard', tab: { id: 1 } },
    ],
    [
      'own id, other extension origin in url',
      {
        id: FAKE_EXTENSION_ID,
        url: `chrome-extension://abcdefghijklmnopabcdefghijklmnop${PAGES.SIDE_PANEL}`,
      },
    ],
    [
      'own url but mismatching origin',
      {
        id: FAKE_EXTENSION_ID,
        url: `${OWN_ORIGIN}${PAGES.SIDE_PANEL}`,
        origin: 'https://evil.example',
      },
    ],
    ['no sender id', { url: `${OWN_ORIGIN}${PAGES.SIDE_PANEL}` }],
    ['no url', { id: FAKE_EXTENSION_ID }],
    ['unknown own page', { id: FAKE_EXTENSION_ID, url: `${OWN_ORIGIN}/src/evil/index.html` }],
    [
      'allowed-looking path in the query only',
      { id: FAKE_EXTENSION_ID, url: `${OWN_ORIGIN}/x?${PAGES.SIDE_PANEL}` },
    ],
    [
      'own page that is not allowed for this message (options)',
      { id: FAKE_EXTENSION_ID, url: `${OWN_ORIGIN}${PAGES.OPTIONS}` },
    ],
    [
      'own page that is not allowed (offscreen)',
      { id: FAKE_EXTENSION_ID, url: `${OWN_ORIGIN}${PAGES.OFFSCREEN}` },
    ],
  ])('refuses %s with FORBIDDEN_SENDER and never calls the handler', async (_name, sender) => {
    const { ext, handled, log } = setup();
    const reply = await ext.deliver(message, sender);
    expect(reply).toMatchObject({ v: 1, ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    expect(handled).toEqual([]);
    expect(log.text()).toContain('message refused (sender)');
  });

  it('a spoofed sender with a malformed payload still gets FORBIDDEN_SENDER (sender checked first)', async () => {
    const { ext } = setup();
    const reply = await ext.deliver(
      { v: 1, type: 'test.echo', payload: { wrong: true } },
      { id: 'abcdefghijklmnopabcdefghijklmnop', url: 'https://evil.example/' },
    );
    expect(reply).toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
  });

  it('client refuses locally when its own context is not an allowed sender', async () => {
    const { client, handled } = setup();
    await expectAppError(
      client(PAGES.OPTIONS, 'OPTIONS').request('test.echo', { text: 'a' }),
      'FORBIDDEN_SENDER',
    );
    expect(handled).toEqual([]);
  });
});

describe('server start-up', () => {
  it('fails fast when a message owned by the context has no handler', () => {
    const ext = new FakeExtension();
    expect(() =>
      createBusServer({
        registry,
        self: 'OFFSCREEN',
        runtime: ext.runtime(PAGES.OFFSCREEN),
        logger: captureLogger().logger,
        handlers: {} as never,
      }),
    ).toThrow(/No handler for test.offscreenOnly/);
  });

  it('defineRegistry / defineMessage reject inconsistent definitions', () => {
    const def = registry['test.echo'];
    expect(() => defineRegistry({ 'wrong.key': def })).toThrow(/does not match/);
    expect(() => defineMessage({ ...def, type: 'NoDots' })).toThrow(/Invalid message type/);
    expect(() => defineMessage({ ...def, timeoutMs: 0 })).toThrow(/Invalid timeout/);
    expect(() => defineMessage({ ...def, from: [] })).toThrow(/No allowed senders/);
  });
});

describe('sender policy without getManifest (offscreen document, Step 2.7)', () => {
  it('falls back to the built service-worker script name', async () => {
    const { senderPolicyFor, resolveSenderContext, SERVICE_WORKER_SCRIPT } =
      await import('../../src/core/bus/sender');
    const runtime = new FakeExtension().runtime(PAGES.OFFSCREEN);
    // Like an offscreen document: messaging only, no getManifest.
    const reduced = {
      id: runtime.id,
      sendMessage: (m: unknown) => runtime.sendMessage(m),
      onMessage: runtime.onMessage,
    };
    const policy = senderPolicyFor(reduced);
    expect(policy.serviceWorkerPath).toBe(`/${SERVICE_WORKER_SCRIPT}`);
    const swSender = {
      id: FAKE_EXTENSION_ID,
      url: `${OWN_ORIGIN}/${SERVICE_WORKER_SCRIPT}`,
      origin: OWN_ORIGIN,
    };
    const panelSender = { id: FAKE_EXTENSION_ID, url: `${OWN_ORIGIN}${PAGES.SIDE_PANEL}` };
    expect(resolveSenderContext(swSender, policy)).toBe('SERVICE_WORKER');
    expect(resolveSenderContext(panelSender, policy)).toBe('SIDE_PANEL'); // never SERVICE_WORKER
  });
});
