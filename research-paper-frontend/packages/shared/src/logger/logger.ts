// Levelled logger with redaction (CLAUDE.md F7, OPS-01). Works in every context
// (service worker, offscreen page, Web Workers, UI pages, Node tests): no DOM, no chrome.*.
//
// Spring analogy: an SLF4J Logger whose appender always runs a masking converter.
import { redact, redactString } from './redact';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface LogRecord {
  ts: number;
  level: LogLevel;
  scope: string;
  message: string;
  /** Already redacted, JSON-safe. */
  data?: unknown;
}

export type LogSink = (record: LogRecord) => void;

export interface Logger {
  debug(message: string, data?: unknown): void;
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
  /** Same sink and level, scope `parent:child`. */
  child(scope: string): Logger;
}

export interface LoggerOptions {
  scope: string;
  minLevel?: LogLevel;
  sink?: LogSink;
  clock?: () => number;
}

const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

type ConsoleMethod = (...args: unknown[]) => void;
interface ConsoleLike {
  debug: ConsoleMethod;
  info: ConsoleMethod;
  warn: ConsoleMethod;
  error: ConsoleMethod;
}

/**
 * Default sink: the console. This is the only console use allowed in production code (F7).
 * Reached through globalThis because this package is compiled without DOM/Node typings.
 */
export const consoleSink: LogSink = (record) => {
  const out = (globalThis as unknown as { console?: ConsoleLike }).console;
  if (out === undefined) return;
  const line = `[${record.scope}] ${record.message}`;
  const args = record.data === undefined ? [line] : [line, record.data];
  out[record.level](...args);
};

export function createLogger(options: LoggerOptions): Logger {
  const minLevel = options.minLevel ?? 'info';
  const sink = options.sink ?? consoleSink;
  const clock = options.clock ?? Date.now;

  const log = (level: LogLevel, message: string, data: unknown): void => {
    if (RANK[level] < RANK[minLevel]) return;
    const record: LogRecord = {
      ts: clock(),
      level,
      scope: options.scope,
      message: redactString(message),
    };
    if (data !== undefined) record.data = redact(data);
    try {
      sink(record);
    } catch {
      // A failing sink must never break the caller.
    }
  };

  return {
    debug: (m, d) => {
      log('debug', m, d);
    },
    info: (m, d) => {
      log('info', m, d);
    },
    warn: (m, d) => {
      log('warn', m, d);
    },
    error: (m, d) => {
      log('error', m, d);
    },
    child: (scope) => createLogger({ scope: `${options.scope}:${scope}`, minLevel, sink, clock }),
  };
}
