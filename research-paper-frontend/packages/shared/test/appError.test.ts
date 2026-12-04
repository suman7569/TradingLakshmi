// T-OPS-02-FU: AppError standard.
import { describe, expect, it } from 'vitest';
import { APP_ERROR_CODES, AppError, AppErrorWire, isAppError } from '../src/errors/appError';

describe('AppError', () => {
  it('carries code, userMessage, safeDetails, retryable and cause', () => {
    const cause = new Error('low-level failure with token abc:def');
    const error = new AppError('MESSAGE_TIMEOUT', { safeDetails: { type: 'vault.unlock' }, cause });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('AppError');
    expect(error.code).toBe('MESSAGE_TIMEOUT');
    expect(error.userMessage).toMatch(/took too long/);
    expect(error.retryable).toBe(true);
    expect(error.safeDetails).toEqual({ type: 'vault.unlock' });
    expect(error.cause).toBe(cause);
    // The cause's text is never copied into the message.
    expect(error.message).toBe(`MESSAGE_TIMEOUT: ${error.userMessage}`);
  });

  it('every code has a catalogue entry with a non-empty user message', () => {
    for (const code of APP_ERROR_CODES) {
      const e = new AppError(code);
      expect(e.userMessage.length).toBeGreaterThan(5);
      expect(typeof e.retryable).toBe('boolean');
    }
  });

  it('toWire never includes the cause and round-trips through fromWire', () => {
    const error = new AppError('VAULT_WAIT', {
      safeDetails: { until: 1_764_405_000_000 },
      cause: new Error('secret internals'),
    });
    const wire = error.toWire();
    expect(AppErrorWire.parse(wire)).toEqual(wire);
    expect(JSON.stringify(wire)).not.toContain('secret internals');
    expect(wire).toEqual({
      code: 'VAULT_WAIT',
      message: error.userMessage,
      retryable: true,
      details: { until: 1_764_405_000_000 },
    });
    const back = AppError.fromWire(JSON.parse(JSON.stringify(wire)));
    expect(back.code).toBe('VAULT_WAIT');
    expect(back.safeDetails).toEqual({ until: 1_764_405_000_000 });
    expect(back.cause).toBeUndefined();
  });

  it('fromWire turns malformed or unknown errors into INVALID_MESSAGE', () => {
    expect(AppError.fromWire({ code: 'NOPE', message: 'x', retryable: false }).code).toBe(
      'INVALID_MESSAGE',
    );
    expect(AppError.fromWire('boom').code).toBe('INVALID_MESSAGE');
    expect(
      AppError.fromWire({ code: 'INTERNAL', message: 'x', retryable: false, extra: 1 }).code,
    ).toBe('INVALID_MESSAGE');
  });

  it('redacts sensitive keys that slip into safeDetails', () => {
    const error = new AppError('INTERNAL', {
      safeDetails: { apiKey: 'abc123', note: 'Bearer eyJhbGciOi.eyJzdWIiOi.sig' },
    });
    expect(error.safeDetails).toEqual({ apiKey: '[REDACTED]', note: 'Bearer [REDACTED]' });
  });

  it('from() wraps unknown throwables and passes AppErrors through', () => {
    const original = new AppError('VAULT_LOCKED');
    expect(AppError.from(original)).toBe(original);
    const wrapped = AppError.from(new TypeError('x'));
    expect(wrapped.code).toBe('INTERNAL');
    expect(wrapped.cause).toBeInstanceOf(TypeError);
    expect(AppError.from('str', 'STORAGE_FAILED').code).toBe('STORAGE_FAILED');
    expect(isAppError(wrapped, 'INTERNAL')).toBe(true);
    expect(isAppError(wrapped, 'VAULT_LOCKED')).toBe(false);
    expect(isAppError(new Error('x'))).toBe(false);
  });
});
