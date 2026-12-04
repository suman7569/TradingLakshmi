// Instruments Web Worker (Step 5.1; ADR-005, F2): downloads, parses and stores one exchange of the
// instruments dump OFF every page's main thread. Started by the offscreen document per job and
// terminated after it. No chrome.* APIs here - it talks only to the offscreen page.
import { AppError, createLogger, InstrumentsJob } from '@ocl/shared';
import { openAppDb } from '../core/idb/appDb';
import { runInstrumentsJob } from '../core/market/instrumentsJob';

declare const self: DedicatedWorkerGlobalScope;

const logger = createLogger({ scope: 'worker:instruments' });
let controller: AbortController | null = null;

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  const data = event.data as { type?: unknown; job?: unknown };
  if (data.type === 'abort') {
    controller?.abort();
    return;
  }
  if (data.type !== 'run') return;
  const parsed = InstrumentsJob.safeParse(data.job);
  if (!parsed.success) {
    self.postMessage({
      type: 'result',
      ok: false,
      error: new AppError('INVALID_MESSAGE').toWire(),
    });
    return;
  }
  controller = new AbortController();
  runInstrumentsJob(parsed.data, {
    fetch: (input, init) => fetch(input, init),
    openDb: () => openAppDb(logger),
    onProgress: (p) => {
      self.postMessage({ type: 'progress', ...p });
    },
    logger,
    offMainThread: typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope,
    signal: controller.signal,
  }).then(
    (result) => {
      self.postMessage({ type: 'result', ok: true, data: result });
    },
    (error: unknown) => {
      self.postMessage({ type: 'result', ok: false, error: AppError.from(error).toWire() });
    },
  );
});
