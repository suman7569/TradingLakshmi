/**
 * Rejects if the promise does not settle in `ms` (F3: request timeouts). By default the
 * rejection is `Error('TIMEOUT: ...')`; `onTimeout` lets a caller supply its own error
 * (the message bus uses AppError MESSAGE_TIMEOUT). Step 2.3 added `onTimeout`.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
  onTimeout?: () => Error,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(onTimeout?.() ?? new Error(`TIMEOUT: ${label} after ${String(ms)} ms`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
