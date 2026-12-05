import { AppError } from '@ocl/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_CONFIG } from '../../src/config/aiConfig';
import {
  createGeminiClient,
  type GeminiFetch,
} from '../../src/core/ai/geminiClient';
import { captureLogger } from '../fakes/logger.fake';

const TEST_KEY = 'not-a-real-gemini-key';
const PROMPT = 'Explain this option-chain snapshot.';
const REQUEST = { contents: [{ role: 'user' as const, parts: [{ text: PROMPT }] }] };
const SUCCESS = {
  candidates: [
    {
      content: { parts: [{ text: 'A short answer.' }] },
      finishReason: 'STOP',
    },
  ],
  usageMetadata: {
    promptTokenCount: 12,
    candidatesTokenCount: 5,
    totalTokenCount: 17,
  },
};

afterEach(() => {
  vi.useRealTimers();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setup(fetch: GeminiFetch) {
  const captured = captureLogger();
  return {
    client: createGeminiClient({ logger: captured.logger, fetch }),
    logs: captured.text,
  };
}

function errorResponse(
  status: number,
  apiStatus: string,
  reason?: string,
  message = 'safe fake error',
): Response {
  return jsonResponse(
    {
      error: {
        code: status,
        status: apiStatus,
        message,
        ...(reason === undefined ? {} : { details: [{ reason }] }),
      },
    },
    status,
  );
}

function sseResponse(responses: readonly unknown[]): Response {
  const wire = responses.map((response) => `data: ${JSON.stringify(response)}\r\n\r\n`).join('');
  const bytes = new TextEncoder().encode(wire);
  const widths = [2, 5, 1, 13, 3, 8, 4, 17];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let offset = 0;
      let widthIndex = 0;
      while (offset < bytes.length) {
        const end = Math.min(offset + (widths[widthIndex % widths.length] ?? 1), bytes.length);
        controller.enqueue(bytes.slice(offset, end));
        offset = end;
        widthIndex += 1;
      }
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('Gemini REST client', () => {
  it('uses configured endpoints and model path with the documented API-key header', async () => {
    const fetch = vi.fn<GeminiFetch>().mockResolvedValue(jsonResponse(SUCCESS));
    const { client } = setup(fetch);
    const onResponse = vi.fn();
    const onUsage = vi.fn();

    const result = await client.generateContent(REQUEST, {
      apiKey: TEST_KEY,
      modelId: 'gemini-custom-model',
      onResponse,
      onUsage,
    });

    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(
      `${AI_CONFIG.api.baseUrl}/v1beta/models/gemini-custom-model:generateContent`,
    );
    expect(new URL(url ?? 'https://invalid.test').search).toBe('');
    expect(init?.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'x-goog-api-key': TEST_KEY,
    });
    expect(init?.redirect).toBe('error');
    if (typeof init?.body !== 'string') throw new Error('Expected a JSON request body.');
    expect(JSON.parse(init.body)).toEqual(REQUEST);
    expect(init.signal?.aborted).toBe(false);
    expect(result.candidates?.[0]?.content?.parts?.[0]?.text).toBe('A short answer.');
    expect(onResponse).toHaveBeenCalledWith({
      modelId: 'gemini-custom-model',
      attempt: 1,
      status: 200,
    });
    expect(onUsage).toHaveBeenCalledWith({
      modelId: 'gemini-custom-model',
      usage: SUCCESS.usageMetadata,
      final: true,
    });
  });

  it('streams split SSE frames, omits thought parts, and forwards usage snapshots', async () => {
    const fetch = vi.fn<GeminiFetch>().mockResolvedValue(
      sseResponse([
        {
          candidates: [
            {
              content: { parts: [{ text: 'First ' }, { text: 'private thought', thought: true }] },
            },
          ],
        },
        {
          candidates: [{ content: { parts: [{ text: 'answer.' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4, totalTokenCount: 13 },
        },
      ]),
    );
    const { client } = setup(fetch);
    const chunks: string[] = [];
    const usage = vi.fn();

    const result = await client.streamGenerateContent(REQUEST, {
      apiKey: TEST_KEY,
      onChunk: ({ text }) => {
        chunks.push(text);
      },
      onUsage: usage,
    });

    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(
      `${AI_CONFIG.api.baseUrl}/v1beta/models/${AI_CONFIG.model.id}:streamGenerateContent?alt=sse`,
    );
    expect(init?.headers).toMatchObject({
      Accept: 'text/event-stream',
      'x-goog-api-key': TEST_KEY,
    });
    expect(init?.redirect).toBe('error');
    expect(chunks).toEqual(['First ', 'answer.']);
    expect(result.candidates?.[0]?.finishReason).toBe('STOP');
    expect(usage).toHaveBeenLastCalledWith({
      modelId: AI_CONFIG.model.id,
      usage: { promptTokenCount: 9, candidatesTokenCount: 4, totalTokenCount: 13 },
      final: true,
    });
  });

  it('maps invalid-key, permission, quota, model, and generic request errors without exposing Google text', async () => {
    const scenarios = [
      { response: errorResponse(400, 'INVALID_ARGUMENT', 'API_KEY_INVALID', TEST_KEY), code: 'AI_KEY_INVALID' },
      { response: errorResponse(403, 'PERMISSION_DENIED'), code: 'AI_KEY_NOT_PERMITTED' },
      { response: errorResponse(429, 'RESOURCE_EXHAUSTED'), code: 'AI_QUOTA_EXCEEDED' },
      { response: errorResponse(404, 'NOT_FOUND'), code: 'AI_MODEL_NOT_FOUND' },
      { response: errorResponse(400, 'INVALID_ARGUMENT'), code: 'AI_BAD_REQUEST' },
      { response: errorResponse(400, 'FAILED_PRECONDITION'), code: 'AI_NOT_AVAILABLE_FOR_KEY' },
    ] as const;

    for (const { response, code } of scenarios) {
      const fetch = vi.fn<GeminiFetch>().mockResolvedValue(response);
      const { client, logs } = setup(fetch);
      const thrown = await client.generateContent(REQUEST, { apiKey: TEST_KEY }).catch((error: unknown) => error);

      expect(thrown).toBeInstanceOf(AppError);
      expect(thrown).toMatchObject({ code });
      expect(fetch).toHaveBeenCalledOnce();
      expect(logs()).not.toContain(TEST_KEY);
      expect(logs()).not.toContain(PROMPT);
      if (code === 'AI_MODEL_NOT_FOUND')
        expect((thrown as AppError).userMessage).toContain('Update the model ID in Settings > AI');
    }
  });

  it('maps prompt and candidate safety blocks before yielding blocked text', async () => {
    const promptBlocked = vi.fn<GeminiFetch>().mockResolvedValue(
      jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } }),
    );
    await expect(
      setup(promptBlocked).client.generateContent(REQUEST, { apiKey: TEST_KEY }),
    ).rejects.toMatchObject({ code: 'AI_PROMPT_BLOCKED' });

    const candidateBlocked = vi.fn<GeminiFetch>().mockResolvedValue(
      sseResponse([
        {
          candidates: [
            {
              content: { parts: [{ text: 'blocked output' }] },
              finishReason: 'SAFETY',
            },
          ],
        },
      ]),
    );
    const onChunk = vi.fn();
    await expect(
      setup(candidateBlocked).client.streamGenerateContent(REQUEST, {
        apiKey: TEST_KEY,
        onChunk,
      }),
    ).rejects.toMatchObject({ code: 'AI_RESPONSE_BLOCKED' });
    expect(onChunk).not.toHaveBeenCalled();
  });

  it('retries only configured transient statuses and network errors', async () => {
    vi.useFakeTimers();
    for (const [status, apiStatus, code] of [
      [500, 'INTERNAL', 'AI_SERVER_ERROR'],
      [503, 'UNAVAILABLE', 'AI_SERVICE_BUSY'],
      [504, 'DEADLINE_EXCEEDED', 'AI_SERVER_TIMEOUT'],
    ] as const) {
      const retryableFetch = vi
        .fn<GeminiFetch>()
        .mockResolvedValueOnce(errorResponse(status, apiStatus))
        .mockResolvedValueOnce(jsonResponse(SUCCESS));
      const retryable = setup(retryableFetch).client.generateContent(REQUEST, {
        apiKey: TEST_KEY,
      });

      await vi.advanceTimersByTimeAsync(AI_CONFIG.retry.backoffMs);
      await expect(retryable).resolves.toMatchObject({
        candidates: [{ finishReason: 'STOP' }],
      });
      expect(retryableFetch).toHaveBeenCalledTimes(2);

      const exhaustedFetch = vi
        .fn<GeminiFetch>()
        .mockImplementation(() => Promise.resolve(errorResponse(status, apiStatus)));
      const exhausted = setup(exhaustedFetch).client.generateContent(REQUEST, {
        apiKey: TEST_KEY,
      });
      const exhaustedAssertion = expect(exhausted).rejects.toMatchObject({ code });
      await vi.advanceTimersByTimeAsync(AI_CONFIG.retry.backoffMs);
      await exhaustedAssertion;
      expect(exhaustedFetch).toHaveBeenCalledTimes(2);
    }

    const noRetryFetch = vi.fn<GeminiFetch>().mockResolvedValue(errorResponse(429, 'RESOURCE_EXHAUSTED'));
    await expect(
      setup(noRetryFetch).client.generateContent(REQUEST, { apiKey: TEST_KEY }),
    ).rejects.toMatchObject({ code: 'AI_QUOTA_EXCEEDED' });
    expect(noRetryFetch).toHaveBeenCalledOnce();

    const networkFetch = vi
      .fn<GeminiFetch>()
      .mockRejectedValueOnce(new TypeError('network details must not be logged'))
      .mockResolvedValueOnce(jsonResponse(SUCCESS));
    const networkRetry = setup(networkFetch).client.generateContent(REQUEST, { apiKey: TEST_KEY });
    await vi.advanceTimersByTimeAsync(AI_CONFIG.retry.backoffMs);
    await expect(networkRetry).resolves.toBeDefined();
    expect(networkFetch).toHaveBeenCalledTimes(2);
  });

  it('does not retry after stream output has started and maps the transport failure', async () => {
    const encoder = new TextEncoder();
    let readCount = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (readCount === 0) {
          readCount += 1;
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'partial' }] } }] })}\n\n`,
            ),
          );
          return;
        }
        controller.error(new TypeError('connection reset'));
      },
    });
    const fetch = vi.fn<GeminiFetch>().mockResolvedValue(
      new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    );
    const { client } = setup(fetch);
    const chunks: string[] = [];

    await expect(
      client.streamGenerateContent(REQUEST, {
        apiKey: TEST_KEY,
        onChunk: ({ text }) => {
          chunks.push(text);
        },
      }),
    ).rejects.toMatchObject({ code: 'AI_NETWORK_ERROR' });
    expect(chunks).toEqual(['partial']);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('supports caller abort and enforces the configured total timeout', async () => {
    const pendingFetch = vi.fn<GeminiFetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener(
            'abort',
            () => {
              reject(new DOMException('Request aborted', 'AbortError'));
            },
            { once: true },
          );
        }),
    );
    const { client } = setup(pendingFetch);
    const controller = new AbortController();
    const cancelled = client.generateContent(REQUEST, {
      apiKey: TEST_KEY,
      signal: controller.signal,
    });
    await Promise.resolve();
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ code: 'AI_CANCELLED' });
    const pendingFetchCall = pendingFetch.mock.calls[0];
    if (pendingFetchCall === undefined) throw new Error('Expected fetch to be called.');
    const pendingFetchSignal = pendingFetchCall[1].signal;
    if (pendingFetchSignal === undefined || pendingFetchSignal === null) {
      throw new Error('Expected an abort signal.');
    }
    expect(pendingFetchSignal.aborted).toBe(true);

    vi.useFakeTimers();
    const timedClient = setup(pendingFetch).client;
    const timedOut = timedClient.generateContent(REQUEST, { apiKey: TEST_KEY });
    const timedOutAssertion = expect(timedOut).rejects.toMatchObject({ code: 'AI_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(AI_CONFIG.timeouts.totalMs);
    await timedOutAssertion;

    const streamFetch = vi.fn<GeminiFetch>().mockResolvedValue(
      new Response(new ReadableStream<Uint8Array>(), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    const streamClient = setup(streamFetch).client;
    const onChunk = vi.fn();
    const streamTimeout = streamClient.streamGenerateContent(REQUEST, {
      apiKey: TEST_KEY,
      onChunk,
    });
    const streamTimeoutAssertion = expect(streamTimeout).rejects.toMatchObject({
      code: 'AI_TIMEOUT',
    });
    await vi.advanceTimersByTimeAsync(AI_CONFIG.timeouts.firstByteMs);
    await streamTimeoutAssertion;
    expect(onChunk).not.toHaveBeenCalled();
  });
});
