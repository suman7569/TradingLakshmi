// T-OPS-01-FU: logger levels and secret redaction (CLAUDE.md F7).
import { describe, expect, it } from 'vitest';
import { AppError } from '../src/errors/appError';
import { createLogger, type LogRecord } from '../src/logger/logger';
import { isSensitiveKey, REDACTED, redact, redactString } from '../src/logger/redact';

const SECRETS = {
  password: 'Hunter2-password-value',
  token: 'tok-1234567890-value',
  secret: 'shh-api-secret-value',
  apikey: 'kite-api-key-value',
  authorization: 'auth-header-value',
};

function capture(minLevel?: 'debug' | 'info' | 'warn' | 'error') {
  const records: LogRecord[] = [];
  const logger = createLogger({
    scope: 'test',
    sink: (r) => records.push(r),
    clock: () => 42,
    ...(minLevel === undefined ? {} : { minLevel }),
  });
  return { logger, records };
}

describe('logger levels', () => {
  it('defaults to info: debug is dropped, info/warn/error kept', () => {
    const { logger, records } = capture();
    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');
    expect(records.map((r) => r.level)).toEqual(['info', 'warn', 'error']);
    expect(records[0]).toEqual({ ts: 42, level: 'info', scope: 'test', message: 'i' });
  });

  it('honours minLevel and child scopes', () => {
    const { logger, records } = capture('warn');
    logger.info('no');
    logger.child('vault').warn('yes');
    expect(records).toHaveLength(1);
    expect(records[0]?.scope).toBe('test:vault');
  });

  it('a throwing sink never breaks the caller', () => {
    const logger = createLogger({
      scope: 's',
      sink: () => {
        throw new Error('sink down');
      },
    });
    expect(() => {
      logger.error('x', { a: 1 });
    }).not.toThrow();
  });
});

describe('redaction', () => {
  it.each([
    ['password', 'Password', 'PASSWORD', 'userPassword', 'new_password'],
    ['token', 'access_token', 'accessToken', 'REFRESH-TOKEN', 'request_token'],
    ['secret', 'api_secret', 'apiSecret', 'clientSecret', 'SECRET'],
    ['apikey', 'apiKey', 'api_key', 'API-KEY', 'x-api-key'],
    ['authorization', 'Authorization', 'AUTHORIZATION', 'proxy-authorization'],
    ['passphrase', 'Passphrase', 'keyB64', 'checksum', 'Cookie'],
  ])('treats %s-like keys as sensitive (case-insensitive)', (...keys) => {
    for (const key of keys) expect(isSensitiveKey(key), key).toBe(true);
  });

  it('does not redact ordinary keys', () => {
    for (const key of ['type', 'code', 'message', 'strike', 'expiry', 'from', 'id']) {
      expect(isSensitiveKey(key), key).toBe(false);
    }
  });

  it('redacts the five required keys in nested objects and arrays, case-insensitive', () => {
    const input = {
      level1: {
        Password: SECRETS.password,
        list: [{ ACCESS_TOKEN: SECRETS.token }, { deeper: { Api_Secret: SECRETS.secret } }],
        headers: { Authorization: SECRETS.authorization, 'X-ApiKey': SECRETS.apikey },
      },
      safe: 'visible',
    };
    const out = redact(input);
    const text = JSON.stringify(out);
    for (const value of Object.values(SECRETS)) expect(text).not.toContain(value);
    expect(out).toEqual({
      level1: {
        Password: REDACTED,
        list: [{ ACCESS_TOKEN: REDACTED }, { deeper: { Api_Secret: REDACTED } }],
        headers: { Authorization: REDACTED, 'X-ApiKey': REDACTED },
      },
      safe: 'visible',
    });
    // input untouched
    expect(input.level1.Password).toBe(SECRETS.password);
  });

  it('redacts a whole sub-tree under a sensitive key', () => {
    expect(redact({ secret: { a: 1, b: [2] } })).toEqual({ secret: REDACTED });
  });

  it('redacts a bare Google API key shape', () => {
    const fakeKey = `AIza${'x'.repeat(35)}`;
    expect(redactString(`key is ${fakeKey} here`)).toBe(`key is ${REDACTED} here`);
  });

  it('redacts credential shapes inside free text', () => {
    const jwt = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl';
    const cases: [string, string][] = [
      ['Authorization: Bearer abc.def.ghi', 'Bearer'],
      ['header token myapikey:myaccesstoken sent', 'token'],
      [`jwt=${jwt}`, 'jwt'],
      // Built at runtime so the secret scanner does not flag this fake key shape.
      ['GET /v1beta/models?key=' + 'AIza' + 'x'.repeat(35), 'key'],
      ['url?api_key=k1&access_token=t1&request_token=r1', 'qs'],
      ['password=hunter2 and secret: s3cr3t', 'kv'],
    ];
    for (const [text] of cases) {
      const out = redactString(text);
      expect(out).toContain(REDACTED);
    }
    expect(redactString('header token myapikey:myaccesstoken sent')).toBe(
      `header token ${REDACTED} sent`,
    );
    expect(redactString('url?api_key=k1&access_token=t1&request_token=r1')).toBe(
      `url?api_key=${REDACTED}&access_token=${REDACTED}&request_token=${REDACTED}`,
    );
    expect(redactString(`x ${jwt} y`)).toBe(`x ${REDACTED} y`);
    expect(redactString('password=hunter2 and secret: s3cr3t')).not.toMatch(/hunter2|s3cr3t/);
    // Ordinary prose is left alone.
    expect(redactString('token expired, please log in')).toBe('token expired, please log in');
  });

  it.each([
    ['JSON', '{"data":{"access_token":"tok-AAA","api_key":"key-BBB","refresh_token":"ref-CCC"}}'],
    ['single quotes', "{'api_secret': 'sec-DDD'}"],
    ['prefixed key', 'newPassword=pw-EEE&currentPassword: pw-FFF'],
    ['client secret', 'client_secret=sec-GGG'],
    ['Kite request token', '/callback?request_token=rt-HHH&action=login&status=success'],
    ['Kite enctoken (must never appear, A2)', 'enctoken=enc-III'],
    ['Basic auth', 'Authorization: Basic dXNlcjpwYXNzd29yZC1KSkpK'],
    ['OAuth code', '/redirect?code=code-KKK&state=s'],
    ['suffixed key', 'totp_code=code-KKK, password_confirmation: pw-EEE'],
  ])('Step 2.7 review: redacts secrets in %s text', (_label, text) => {
    const out = redactString(text);
    expect(out).toContain(REDACTED);
    expect(out).not.toMatch(
      /tok-AAA|key-BBB|ref-CCC|sec-DDD|pw-EEE|pw-FFF|sec-GGG|rt-HHH|enc-III|dXNlcjpwYXNzd29yZC1KSkpK|code-KKK/,
    );
  });

  it('Step 2.7 review: secrets in a JSON response body inside an Error cause are redacted', () => {
    const error = new Error('Kite token exchange failed', {
      cause: { body: '{"status":"success","data":{"access_token":"T0K-LLL","api_key":"K-MMM"}}' },
    });
    const text = JSON.stringify(redact({ error }));
    expect(text).not.toMatch(/T0K-LLL|K-MMM/);
    expect(text).toContain('"status');
  });

  it('handles Errors with cause chains, AppError details, Maps, Sets, typed arrays, cycles', () => {
    const inner = new Error('upstream said Bearer zzz.yyy.xxx');
    const app = new AppError('INTERNAL', { cause: inner, safeDetails: { op: 'x' } });
    const cyclic: Record<string, unknown> = { name: 'c' };
    cyclic['self'] = cyclic;
    const out = redact({
      app,
      map: new Map<string, unknown>([
        ['apiKey', 'k'],
        ['ok', 1],
      ]),
      set: new Set(['a']),
      bytes: new Uint8Array(4),
      big: 10n,
      fn: () => 1,
      cyclic,
    }) as Record<string, unknown>;
    const text = JSON.stringify(out);
    expect(text).not.toContain('zzz.yyy.xxx');
    expect(out['map']).toEqual({ apiKey: REDACTED, ok: 1 });
    expect(out['set']).toEqual(['a']);
    expect(out['bytes']).toBe('[Uint8Array(4 bytes)]');
    expect(out['big']).toBe('10');
    expect(out['fn']).toBe('[Function]');
    expect((out['cyclic'] as Record<string, unknown>)['self']).toBe('[Circular]');
    const appOut = out['app'] as Record<string, unknown>;
    expect(appOut['code']).toBe('INTERNAL');
    expect(appOut['safeDetails']).toEqual({ op: 'x' });
    expect((appOut['cause'] as Record<string, unknown>)['message']).toBe(
      `upstream said Bearer ${REDACTED}`,
    );
  });

  it('limits depth', () => {
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 20; i++) deep = { next: deep };
    expect(JSON.stringify(redact(deep))).toContain('[MaxDepth]');
  });
});

describe('logger + redaction together (what reaches the sink)', () => {
  it('never lets secrets reach the sink, in data or in the message', () => {
    const { logger, records } = capture('debug');
    logger.info(`login with password=${SECRETS.password}`, {
      request: { headers: { authorization: SECRETS.authorization } },
      kite: { api_key: SECRETS.apikey, apiSecret: SECRETS.secret, access_token: SECRETS.token },
      error: new Error(`failed: token ${SECRETS.apikey}:${SECRETS.token}`),
    });
    const text = JSON.stringify(records);
    for (const value of Object.values(SECRETS)) expect(text).not.toContain(value);
    expect(text).toContain(REDACTED);
  });
});
