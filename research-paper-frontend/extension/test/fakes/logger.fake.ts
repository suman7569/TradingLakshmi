// Capturing logger for tests. Test-only.
import { createLogger, type Logger, type LogRecord } from '@ocl/shared';

export const __TEST_ONLY__ = 'OCL_TEST_ONLY_7f3c';

export function captureLogger(): { logger: Logger; records: LogRecord[]; text: () => string } {
  const records: LogRecord[] = [];
  const logger = createLogger({
    scope: 'test',
    minLevel: 'debug',
    sink: (r) => records.push(r),
  });
  return { logger, records, text: () => JSON.stringify(records) };
}
