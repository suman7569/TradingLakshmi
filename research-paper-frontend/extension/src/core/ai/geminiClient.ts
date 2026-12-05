import { AppError, type Logger } from '@ocl/shared';
import { z } from 'zod';
import { AI_CONFIG } from '../../config/aiConfig';

const TokenCount = z.number().int().nonnegative();

const UsageMetadataSchema = z.looseObject({
  promptTokenCount: TokenCount.optional(),
  candidatesTokenCount: TokenCount.optional(),
  thoughtsTokenCount: TokenCount.optional(),
  totalTokenCount: TokenCount.optional(),
});
export type GeminiUsageMetadata = z.infer<typeof UsageMetadataSchema>;

const PartSchema = z.looseObject({
  text: z.string().optional(),
  thought: z.boolean().optional(),
});

const CandidateSchema = z.looseObject({
  content: z
    .looseObject({
      parts: z.array(PartSchema).optional(),
    })
    .optional(),
  finishReason: z.string().optional(),
});

const GenerateContentResponseSchema = z.looseObject({
  candidates: z.array(CandidateSchema).optional(),
  promptFeedback: z.looseObject({ blockReason: z.string().optional() }).optional(),
  usageMetadata: UsageMetadataSchema.optional(),
  responseId: z.string().optional(),
  modelVersion: z.string().optional(),
});
export type GeminiGenerateContentResponse = z.infer<typeof GenerateContentResponseSchema>;

const ApiErrorSchema = z.looseObject({
  code: z.number().int().optional(),
  status: z.string().optional(),
  message: z.string().optional(),
  details: z.array(z.looseObject({ reason: z.string().optional() })).optional(),
});

const ApiErrorEnvelopeSchema = z.looseObject({
  error: ApiErrorSchema,
});

const SafetyFinishReasons = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'LANGUAGE',
]);

export interface GeminiTextPart {
  text: string;
}

export interface GeminiContent {
  role?: 'user' | 'model';
  parts: readonly GeminiTextPart[];
}

export interface GeminiGenerateContentRequest {
  contents: readonly GeminiContent[];
  systemInstruction?: { parts: readonly GeminiTextPart[] };
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
    topP?: number;
    topK?: number;
    stopSequences?: readonly string[];
    thinkingConfig?: {
      includeThoughts?: boolean;
      thinkingBudget?: number;
      thinkingLevel?: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';
    } | null;
  };
  safetySettings?: readonly { category: string; threshold: string }[];
}

export interface GeminiUsageHooks {
  /** One event for each HTTP response, including retryable failures. */
  onResponse?: (event: {
    modelId: string;
    attempt: number;
    status: number;
  }) => void | Promise<void>;
  /** Usage is a response snapshot; streaming callers should retain the latest value. */
  onUsage?: (event: {
    modelId: string;
    usage: GeminiUsageMetadata;
    final: boolean;
  }) => void | Promise<void>;
}

export interface GeminiRequestOptions extends GeminiUsageHooks {
  apiKey: string;
  modelId?: string;
  signal?: AbortSignal;
}

export interface GeminiStreamOptions extends GeminiRequestOptions {
  onChunk: (chunk: { text: string; finishReason?: string }) => void | Promise<void>;
}

export type GeminiFetch = (input: string, init: RequestInit) => Promise<Response>;

export interface GeminiClient {
  generateContent: (
    request: GeminiGenerateContentRequest,
    options: GeminiRequestOptions,
  ) => Promise<GeminiGenerateContentResponse>;
  streamGenerateContent: (
    request: GeminiGenerateContentRequest,
    options: GeminiStreamOptions,
  ) => Promise<GeminiGenerateContentResponse>;
}

class GeminiTransportFailure extends Error {
  override readonly name = 'GeminiTransportFailure';
}

interface RequestControl {
  readonly signal: AbortSignal;
  getAbortError(): AppError | undefined;
  race<T>(promise: Promise<T>, localTimeoutMs?: number): Promise<T>;
  dispose(abortRequest?: boolean): void;
}

function createRequestControl(
  parentSignal: AbortSignal | undefined,
  deadlineAt: number,
): RequestControl {
  if (parentSignal?.aborted === true) throw new AppError('AI_CANCELLED');

  const controller = new AbortController();
  let abortError: AppError | undefined;
  let rejectAbort!: (error: AppError) => void;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  void abortPromise.catch(() => undefined);

  const abort = (error: AppError): void => {
    if (abortError !== undefined) return;
    abortError = error;
    controller.abort();
    rejectAbort(error);
  };

  const onParentAbort = (): void => {
    abort(new AppError('AI_CANCELLED'));
  };
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  const remainingMs = deadlineAt - Date.now();
  const totalTimer =
    remainingMs <= 0
      ? (abort(new AppError('AI_TIMEOUT')), undefined)
      : setTimeout(() => {
          abort(new AppError('AI_TIMEOUT'));
        }, remainingMs);

  return {
    signal: controller.signal,
    getAbortError: () => abortError,
    race: <T>(promise: Promise<T>, localTimeoutMs?: number): Promise<T> => {
      if (abortError !== undefined) return Promise.reject(abortError);
      if (localTimeoutMs === undefined) return Promise.race([promise, abortPromise]);

      const localLimit = Math.min(localTimeoutMs, deadlineAt - Date.now());
      let localTimer: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        localTimer = setTimeout(
          () => {
            const error = new AppError('AI_TIMEOUT');
            abort(error);
            reject(error);
          },
          Math.max(1, localLimit),
        );
      });
      return Promise.race([promise, abortPromise, timeoutPromise]).finally(() => {
        if (localTimer !== undefined) {
          clearTimeout(localTimer);
        }
      });
    },
    dispose: (abortRequest = false): void => {
      if (totalTimer !== undefined) clearTimeout(totalTimer);
      parentSignal?.removeEventListener('abort', onParentAbort);
      if (abortRequest && !controller.signal.aborted) controller.abort();
    },
  };
}

function waitBeforeRetry(
  delayMs: number,
  signal: AbortSignal | undefined,
  deadlineAt: number,
): Promise<void> {
  if (signal?.aborted === true) return Promise.reject(new AppError('AI_CANCELLED'));
  const remainingMs = deadlineAt - Date.now();
  if (remainingMs <= 0) return Promise.reject(new AppError('AI_TIMEOUT'));
  if (delayMs === 0) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const waitsPastDeadline = remainingMs <= delayMs;
    const timer = setTimeout(
      () => {
        cleanup();
        if (waitsPastDeadline) reject(new AppError('AI_TIMEOUT'));
        else resolve();
      },
      Math.min(delayMs, remainingMs),
    );
    const onAbort = (): void => {
      cleanup();
      reject(new AppError('AI_CANCELLED'));
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function endpoint(config: typeof AI_CONFIG, path: string, modelId: string): string {
  const resolvedPath = path
    .replace('{apiVersion}', config.api.apiVersion)
    .replace('{model}', encodeURIComponent(modelId));
  return new URL(resolvedPath, config.api.baseUrl).toString();
}

function modelFromOptions(options: GeminiRequestOptions): string {
  const modelId = (options.modelId ?? AI_CONFIG.model.id).trim();
  if (!new RegExp(AI_CONFIG.model.idPattern).test(modelId)) throw new AppError('AI_BAD_REQUEST');
  if (options.apiKey.trim().length === 0) throw new AppError('AI_KEY_INVALID');
  return modelId;
}

function parseApiError(value: unknown): z.infer<typeof ApiErrorSchema> | undefined {
  const parsed = ApiErrorEnvelopeSchema.safeParse(value);
  return parsed.success ? parsed.data.error : undefined;
}

function parseApiErrorText(text: string): z.infer<typeof ApiErrorSchema> | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0) return undefined;

  const candidates = [trimmed];
  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith('data:')) candidates.push(line.slice(5).trimStart());
  }
  for (const candidate of candidates) {
    try {
      const parsed = parseApiError(JSON.parse(candidate) as unknown);
      if (parsed !== undefined) return parsed;
    } catch {
      continue;
    }
  }
  return undefined;
}

function mapApiError(
  status: number,
  apiError: z.infer<typeof ApiErrorSchema> | undefined,
  modelId: string,
  logger: Logger,
): AppError {
  const reason = apiError?.details?.find((detail) => detail.reason !== undefined)?.reason;
  let code: ConstructorParameters<typeof AppError>[0];

  if ((status === 400 || status === 401) && reason === 'API_KEY_INVALID') code = 'AI_KEY_INVALID';
  else if (status === 403) code = 'AI_KEY_NOT_PERMITTED';
  else if (status === 404) code = 'AI_MODEL_NOT_FOUND';
  else if (status === 429) code = 'AI_QUOTA_EXCEEDED';
  else if (status === 400 && apiError?.status === 'FAILED_PRECONDITION')
    code = 'AI_NOT_AVAILABLE_FOR_KEY';
  else if (status === 400) code = 'AI_BAD_REQUEST';
  else if (status === 500) code = 'AI_SERVER_ERROR';
  else if (status === 503) code = 'AI_SERVICE_BUSY';
  else if (status === 504) code = 'AI_SERVER_TIMEOUT';
  else code = 'AI_REQUEST_FAILED';

  logger.warn('Gemini API request failed', {
    modelId,
    status,
    apiStatus: apiError?.status ?? null,
    apiReason: reason ?? null,
    code,
  });

  return new AppError(code, {
    safeDetails: {
      modelId,
      status,
      ...(apiError?.status === undefined ? {} : { apiStatus: apiError.status }),
    },
  });
}

function parseResponse(
  raw: unknown,
  status: number,
  modelId: string,
  logger: Logger,
): GeminiGenerateContentResponse {
  const apiError = parseApiError(raw);
  if (apiError !== undefined) throw mapApiError(apiError.code ?? status, apiError, modelId, logger);

  const parsed = GenerateContentResponseSchema.safeParse(raw);
  if (!parsed.success) {
    logger.warn('Gemini response did not match the response schema', { modelId, status });
    throw new AppError('AI_RESPONSE_INVALID', { safeDetails: { modelId, status } });
  }
  return parsed.data;
}

function assertNotBlocked(
  response: GeminiGenerateContentResponse,
  modelId: string,
  logger: Logger,
): void {
  const promptBlock = response.promptFeedback?.blockReason;
  if (promptBlock !== undefined && promptBlock !== 'BLOCK_REASON_UNSPECIFIED') {
    logger.info('Gemini blocked the prompt', { modelId, blockReason: promptBlock });
    throw new AppError('AI_PROMPT_BLOCKED', {
      safeDetails: { modelId, blockReason: promptBlock },
    });
  }

  const finishReason = response.candidates?.find(
    (candidate) =>
      candidate.finishReason !== undefined && SafetyFinishReasons.has(candidate.finishReason),
  )?.finishReason;
  if (finishReason !== undefined) {
    logger.info('Gemini blocked the response', { modelId, finishReason });
    throw new AppError('AI_RESPONSE_BLOCKED', {
      safeDetails: { modelId, finishReason },
    });
  }
}

function responseText(response: GeminiGenerateContentResponse): string {
  return (response.candidates?.[0]?.content?.parts ?? [])
    .filter((part) => part.thought !== true)
    .map((part) => part.text ?? '')
    .join('');
}

function finishReason(response: GeminiGenerateContentResponse): string | undefined {
  return response.candidates?.[0]?.finishReason;
}

async function fetchWithControl(
  fetcher: GeminiFetch,
  url: string,
  init: RequestInit,
  control: RequestControl,
): Promise<Response> {
  try {
    return await control.race(fetcher(url, init));
  } catch (error) {
    const abortError = control.getAbortError();
    if (abortError !== undefined) throw abortError;
    throw new GeminiTransportFailure('Gemini network request failed', { cause: error });
  }
}

async function readResponseText(response: Response, control: RequestControl): Promise<string> {
  try {
    return await control.race(response.text());
  } catch (error) {
    const abortError = control.getAbortError();
    if (abortError !== undefined) throw abortError;
    throw new GeminiTransportFailure('Gemini response body could not be read', { cause: error });
  }
}

function requestHeaders(apiKey: string, streaming: boolean): HeadersInit {
  return {
    'Content-Type': 'application/json',
    Accept: streaming ? 'text/event-stream' : 'application/json',
    'x-goog-api-key': apiKey.trim(),
  };
}

function requestInit(
  request: GeminiGenerateContentRequest,
  apiKey: string,
  streaming: boolean,
  signal: AbortSignal,
): RequestInit {
  return {
    method: 'POST',
    headers: requestHeaders(apiKey, streaming),
    body: JSON.stringify(request),
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal,
  };
}

function isRetryableStatus(status: number): boolean {
  return AI_CONFIG.retry.retryStatuses.includes(status);
}

function toNetworkError(modelId: string, logger: Logger, cause: unknown): AppError {
  logger.warn('Gemini network request could not be completed', { modelId });
  return new AppError('AI_NETWORK_ERROR', { cause, safeDetails: { modelId } });
}

async function* readSseData(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  control: RequestControl,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  let dataLines: string[] = [];
  let receivedBytes = false;
  let done = false;

  const consumeLine = (line: string): string | undefined => {
    if (line === '') {
      if (dataLines.length === 0) return undefined;
      const data = dataLines.join('\n');
      dataLines = [];
      return data;
    }
    if (line.startsWith(':')) return undefined;
    if (line.startsWith('data:')) {
      let data = line.slice(5);
      if (data.startsWith(' ')) data = data.slice(1);
      dataLines.push(data);
    }
    return undefined;
  };

  while (!done) {
    let result: ReadableStreamReadResult<Uint8Array>;
    try {
      result = await control.race(
        reader.read(),
        receivedBytes ? AI_CONFIG.timeouts.idleBetweenChunksMs : AI_CONFIG.timeouts.firstByteMs,
      );
    } catch (error) {
      const abortError = control.getAbortError();
      if (abortError !== undefined) throw abortError;
      throw new GeminiTransportFailure('Gemini stream could not be read', { cause: error });
    }

    if (result.done) {
      done = true;
      continue;
    }
    const bytes = result.value;
    if (bytes.byteLength === 0) continue;
    receivedBytes = true;
    buffer += decoder.decode(bytes, { stream: true });

    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const data = consumeLine(line);
      if (data !== undefined) yield data;
    }
  }

  buffer += decoder.decode();
  if (buffer.length > 0) {
    const data = consumeLine(buffer.replace(/\r$/, ''));
    if (data !== undefined) yield data;
  }
  const finalData = consumeLine('');
  if (finalData !== undefined) yield finalData;
}

export function createGeminiClient(dependencies: {
  logger: Logger;
  fetch?: GeminiFetch;
}): GeminiClient {
  const { logger } = dependencies;
  const fetcher: GeminiFetch =
    dependencies.fetch ?? ((input, init) => globalThis.fetch(input, init));

  const generateContent = async (
    request: GeminiGenerateContentRequest,
    options: GeminiRequestOptions,
  ): Promise<GeminiGenerateContentResponse> => {
    const modelId = modelFromOptions(options);
    const url = endpoint(AI_CONFIG, AI_CONFIG.api.generatePath, modelId);
    const deadlineAt = Date.now() + AI_CONFIG.timeouts.totalMs;

    for (let attempt = 0; ; attempt += 1) {
      const control = createRequestControl(options.signal, deadlineAt);
      let completed = false;
      try {
        let response: Response;
        try {
          response = await fetchWithControl(
            fetcher,
            url,
            requestInit(request, options.apiKey, false, control.signal),
            control,
          );
        } catch (error) {
          if (
            error instanceof GeminiTransportFailure &&
            attempt < AI_CONFIG.retry.maxRetriesBeforeFirstChunk
          ) {
            logger.warn('Gemini transport failed before a response; retrying', {
              modelId,
              attempt: attempt + 1,
            });
            control.dispose(true);
            await waitBeforeRetry(AI_CONFIG.retry.backoffMs, options.signal, deadlineAt);
            continue;
          }
          if (error instanceof GeminiTransportFailure)
            throw toNetworkError(modelId, logger, error.cause);
          throw error;
        }

        await control.race(
          Promise.resolve(
            options.onResponse?.({ modelId, attempt: attempt + 1, status: response.status }),
          ),
        );
        logger.debug('Gemini response received', { modelId, status: response.status });

        if (!response.ok) {
          if (
            isRetryableStatus(response.status) &&
            attempt < AI_CONFIG.retry.maxRetriesBeforeFirstChunk
          ) {
            await response.body?.cancel();
            control.dispose(true);
            logger.warn('Retrying a transient Gemini HTTP response', {
              modelId,
              status: response.status,
              attempt: attempt + 1,
            });
            await waitBeforeRetry(AI_CONFIG.retry.backoffMs, options.signal, deadlineAt);
            continue;
          }
          const body = await readResponseText(response, control);
          throw mapApiError(response.status, parseApiErrorText(body), modelId, logger);
        }

        const body = await readResponseText(response, control);
        let raw: unknown;
        try {
          raw = JSON.parse(body) as unknown;
        } catch (cause) {
          logger.warn('Gemini returned invalid JSON', { modelId, status: response.status });
          throw new AppError('AI_RESPONSE_INVALID', {
            cause,
            safeDetails: { modelId, status: response.status },
          });
        }
        const result = parseResponse(raw, response.status, modelId, logger);
        await control.race(
          Promise.resolve(
            options.onUsage?.({
              modelId,
              usage: result.usageMetadata ?? {},
              final: true,
            }),
          ),
        );
        assertNotBlocked(result, modelId, logger);
        completed = true;
        return result;
      } finally {
        control.dispose(!completed);
      }
    }
  };

  const streamGenerateContent = async (
    request: GeminiGenerateContentRequest,
    options: GeminiStreamOptions,
  ): Promise<GeminiGenerateContentResponse> => {
    const modelId = modelFromOptions(options);
    const url = endpoint(AI_CONFIG, AI_CONFIG.api.streamPath, modelId);
    const deadlineAt = Date.now() + AI_CONFIG.timeouts.totalMs;

    for (let attempt = 0; ; attempt += 1) {
      const control = createRequestControl(options.signal, deadlineAt);
      let receivedResponseChunk = false;
      let completed = false;
      try {
        let response: Response;
        try {
          response = await fetchWithControl(
            fetcher,
            url,
            requestInit(request, options.apiKey, true, control.signal),
            control,
          );
        } catch (error) {
          if (
            error instanceof GeminiTransportFailure &&
            attempt < AI_CONFIG.retry.maxRetriesBeforeFirstChunk
          ) {
            logger.warn('Gemini stream transport failed before a response; retrying', {
              modelId,
              attempt: attempt + 1,
            });
            control.dispose(true);
            await waitBeforeRetry(AI_CONFIG.retry.backoffMs, options.signal, deadlineAt);
            continue;
          }
          if (error instanceof GeminiTransportFailure)
            throw toNetworkError(modelId, logger, error.cause);
          throw error;
        }

        await control.race(
          Promise.resolve(
            options.onResponse?.({ modelId, attempt: attempt + 1, status: response.status }),
          ),
        );
        logger.debug('Gemini stream response received', { modelId, status: response.status });

        if (!response.ok) {
          if (
            isRetryableStatus(response.status) &&
            attempt < AI_CONFIG.retry.maxRetriesBeforeFirstChunk
          ) {
            await response.body?.cancel();
            control.dispose(true);
            logger.warn('Retrying a transient Gemini stream response', {
              modelId,
              status: response.status,
              attempt: attempt + 1,
            });
            await waitBeforeRetry(AI_CONFIG.retry.backoffMs, options.signal, deadlineAt);
            continue;
          }
          const body = await readResponseText(response, control);
          throw mapApiError(response.status, parseApiErrorText(body), modelId, logger);
        }

        if (response.body === null)
          throw new AppError('AI_RESPONSE_INVALID', { safeDetails: { modelId } });

        const reader = response.body.getReader();
        let lastResponse: GeminiGenerateContentResponse | undefined;
        try {
          for await (const data of readSseData(reader, control)) {
            const trimmed = data.trim();
            if (trimmed.length === 0 || trimmed === '[DONE]') continue;

            let raw: unknown;
            try {
              raw = JSON.parse(trimmed) as unknown;
            } catch (cause) {
              throw new AppError('AI_RESPONSE_INVALID', { cause, safeDetails: { modelId } });
            }
            const chunk = parseResponse(raw, response.status, modelId, logger);
            receivedResponseChunk = true;
            const reason = finishReason(chunk);
            await control.race(
              Promise.resolve(
                options.onUsage?.({
                  modelId,
                  usage: chunk.usageMetadata ?? {},
                  final: reason !== undefined,
                }),
              ),
            );
            assertNotBlocked(chunk, modelId, logger);
            const text = responseText(chunk);
            if (text.length > 0)
              await control.race(
                Promise.resolve(
                  options.onChunk({
                    text,
                    ...(reason === undefined ? {} : { finishReason: reason }),
                  }),
                ),
              );
            lastResponse = chunk;
          }
        } catch (error) {
          if (
            error instanceof GeminiTransportFailure &&
            !receivedResponseChunk &&
            attempt < AI_CONFIG.retry.maxRetriesBeforeFirstChunk
          ) {
            logger.warn(
              'Gemini stream transport failed before the first response chunk; retrying',
              {
                modelId,
                attempt: attempt + 1,
              },
            );
            control.dispose(true);
            await waitBeforeRetry(AI_CONFIG.retry.backoffMs, options.signal, deadlineAt);
            continue;
          }
          if (error instanceof GeminiTransportFailure)
            throw toNetworkError(modelId, logger, error.cause);
          throw error;
        } finally {
          reader.releaseLock();
        }

        if (lastResponse === undefined)
          throw new AppError('AI_RESPONSE_INVALID', { safeDetails: { modelId } });
        completed = true;
        return lastResponse;
      } finally {
        control.dispose(!completed);
      }
    }
  };

  return { generateContent, streamGenerateContent };
}
