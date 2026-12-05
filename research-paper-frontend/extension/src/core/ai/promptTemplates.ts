import { AppError } from '@ocl/shared';
import { z } from 'zod';
import { AI_CONFIG } from '../../config/aiConfig';
import { AIContextSchema, serializeAIContext, type AIContext } from './aiContext';
import type {
  GeminiClient,
  GeminiGenerateContentRequest,
  GeminiStreamOptions,
} from './geminiClient';
import { GUARD_CONFIG, type GuardConfig } from './guardConfig';
import explainChain from './prompts/v1/explain-chain.txt?raw';
import explainMetric from './prompts/v1/explain-metric.txt?raw';
import qa from './prompts/v1/qa.txt?raw';
import system from './prompts/v1/system.txt?raw';
import whatChanged from './prompts/v1/what-changed.txt?raw';
import manifestJson from './prompts/v1/manifest.json';

const PromptManifestSchema = z.strictObject({
  version: z.string().regex(/^[a-z0-9.-]{1,20}$/),
  files: z.strictObject({
    system: z.literal('system.txt'),
    explainChain: z.literal('explain-chain.txt'),
    explainMetric: z.literal('explain-metric.txt'),
    whatChanged: z.literal('what-changed.txt'),
    qa: z.literal('qa.txt'),
  }),
  sha256: z.strictObject({
    system: z.string().regex(/^[a-f0-9]{64}$/),
    explainChain: z.string().regex(/^[a-f0-9]{64}$/),
    explainMetric: z.string().regex(/^[a-f0-9]{64}$/),
    whatChanged: z.string().regex(/^[a-f0-9]{64}$/),
    qa: z.string().regex(/^[a-f0-9]{64}$/),
  }),
});

const PROMPT_MANIFEST = PromptManifestSchema.parse(manifestJson);
const PROMPT_TEXTS = { system, explainChain, explainMetric, whatChanged, qa };

export type PromptTemplateId = 'explain-chain' | 'explain-metric' | 'what-changed' | 'qa';
export type MetricId =
  'PCR_OI' | 'PCR_VOLUME' | 'MAX_PAIN' | 'OI_CHANGE' | 'BUILD_UP' | 'SUPPORT_RESISTANCE' | 'STANCE';

export interface PromptHistoryTurn {
  role: 'user' | 'model';
  text: string;
}

export interface AssemblePromptInput {
  template: PromptTemplateId;
  context: AIContext;
  question?: string;
  metric?: MetricId;
  windowMinutes?: number;
  history?: readonly PromptHistoryTurn[];
}

export interface PromptAssemblyOptions {
  guardConfig?: GuardConfig;
}

export interface GuardCheck {
  blocked: boolean;
  warning: boolean;
  matches: string[];
  text: string;
}

export const OUTPUT_BLOCKED_TEXT = AI_CONFIG.guard.blockedOutputText;
export const OUTPUT_WARNING_TEXT =
  'Parts of this answer may read like advice or a prediction. It is not advice; treat it only as an explanation of the data.';

const METRIC_NAMES: Record<MetricId, string> = {
  PCR_OI: 'Open-interest put-call ratio',
  PCR_VOLUME: 'Volume put-call ratio',
  MAX_PAIN: 'Max pain',
  OI_CHANGE: 'Open-interest change',
  BUILD_UP: 'Option build-up',
  SUPPORT_RESISTANCE: 'Open-interest support and resistance',
  STANCE: 'Market stance',
};

const REQUEST_BLOCK_TEXT = AI_CONFIG.guard.adviceRefusalText;

async function hashText(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function verifyPromptManifest(): Promise<
  Readonly<Record<keyof typeof PROMPT_TEXTS, string>>
> {
  if (PROMPT_MANIFEST.version !== AI_CONFIG.prompts.version)
    throw new AppError('AI_PROMPT_INVALID');
  for (const key of Object.keys(PROMPT_TEXTS) as (keyof typeof PROMPT_TEXTS)[]) {
    if ((await hashText(PROMPT_TEXTS[key])) !== PROMPT_MANIFEST.sha256[key])
      throw new AppError('AI_PROMPT_INVALID');
  }
  return PROMPT_TEXTS;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function patternsFor(patterns: readonly string[], flags: string): RegExp[] {
  return patterns.map((pattern) => {
    try {
      return new RegExp(pattern, flags);
    } catch (cause) {
      throw new AppError('AI_PROMPT_INVALID', { cause });
    }
  });
}

function removeAllowPhrases(text: string, guard: GuardConfig): string {
  let filtered = text;
  for (const phrase of guard.allowPhrases) {
    filtered = filtered.replace(new RegExp(escapeRegex(phrase), guard.flags), ' ');
  }
  return filtered;
}

function adviceWordPatterns(guard: GuardConfig): RegExp[] {
  return guard.adviceWords.map(
    (word) =>
      new RegExp(
        `\\b(?:you|one|i|we)\\s+(?:should|must|recommend(?:s|ed)?|suggest(?:s|ed)?)\\s+(?:to\\s+)?${escapeRegex(word)}\\b`,
        guard.flags,
      ),
  );
}

export function checkAdviceQuestion(
  question: string,
  guard: GuardConfig = GUARD_CONFIG,
): GuardCheck {
  const normalized = removeAllowPhrases(question, guard);
  const matches = patternsFor(guard.adviceRequestPatterns, guard.flags)
    .filter((pattern) => pattern.test(normalized))
    .map((pattern) => pattern.source);
  return {
    blocked: matches.length > 0,
    warning: false,
    matches,
    text: matches.length > 0 ? REQUEST_BLOCK_TEXT : question,
  };
}

export function checkAdviceOutput(
  text: string,
  mode: 'warn' | 'block' = AI_CONFIG.guard.mode,
  guard: GuardConfig = GUARD_CONFIG,
): GuardCheck {
  const normalized = removeAllowPhrases(text, guard);
  const patterns = [
    ...patternsFor(guard.adviceOutputPatterns, guard.flags),
    ...adviceWordPatterns(guard),
  ];
  const matches = patterns
    .filter((pattern) => pattern.test(normalized))
    .map((pattern) => pattern.source);
  if (matches.length === 0) return { blocked: false, warning: false, matches, text };
  if (mode === 'block')
    return { blocked: true, warning: false, matches, text: OUTPUT_BLOCKED_TEXT };
  return { blocked: false, warning: true, matches, text };
}

function stripBlockDelimiters(text: string): string {
  return text.replace(/<\/?\s*(?:DATA|QUESTION|HISTORY)\b[^>]*>/gi, '');
}

function replacePlaceholders(template: string, values: Readonly<Record<string, string>>): string {
  const rendered = template.replace(/\{\{([a-zA-Z]+)}}/g, (placeholder, key: string) => {
    const value = values[key];
    if (value === undefined) throw new AppError('AI_PROMPT_INVALID');
    return value;
  });
  if (/\{\{[^}]+}}/.test(rendered)) throw new AppError('AI_PROMPT_INVALID');
  return rendered;
}

function taskText(
  input: AssemblePromptInput,
  context: AIContext,
  promptTexts: Readonly<Record<keyof typeof PROMPT_TEXTS, string>>,
): string {
  const common = {
    underlyingSymbol: context.underlying.symbol,
    expiry: context.expiry,
  };
  switch (input.template) {
    case 'explain-chain':
      return replacePlaceholders(promptTexts.explainChain, common);
    case 'explain-metric': {
      if (input.metric === undefined) throw new AppError('AI_PROMPT_INVALID');
      return replacePlaceholders(promptTexts.explainMetric, {
        ...common,
        metricName: METRIC_NAMES[input.metric],
      });
    }
    case 'what-changed': {
      if (
        context.recentChanges === undefined ||
        context.recentChanges === null ||
        input.windowMinutes === undefined ||
        !AI_CONFIG.whatChanged.windowsMinutes.includes(input.windowMinutes) ||
        context.recentChanges.windowMinutes !== input.windowMinutes
      )
        throw new AppError('AI_NO_DATA');
      return replacePlaceholders(promptTexts.whatChanged, {
        ...common,
        windowMinutes: String(input.windowMinutes),
      });
    }
    case 'qa':
      return replacePlaceholders(promptTexts.qa, common);
  }
}

export async function assembleAiRequest(
  input: AssemblePromptInput,
  options: PromptAssemblyOptions = {},
): Promise<GeminiGenerateContentRequest> {
  const promptTexts = await verifyPromptManifest();
  const context = AIContextSchema.parse(input.context);
  const serializedContext = serializeAIContext(context);
  const task = taskText(input, context, promptTexts);
  const history = input.history ?? [];
  if (input.template !== 'qa' && history.length > 0) throw new AppError('AI_PROMPT_INVALID');

  const historyLimit = AI_CONFIG.limits.maxHistoryTurns * 2;
  const recentHistory = historyLimit === 0 ? [] : history.slice(-historyLimit);
  const contents: GeminiGenerateContentRequest['contents'][number][] = recentHistory.map(
    (turn) => ({
      role: turn.role,
      parts: [
        {
          text: `<HISTORY role="${turn.role}">\n${stripBlockDelimiters(turn.text)}\n</HISTORY>`,
        },
      ],
    }),
  );
  let finalText = `${task}\n<DATA>\n${serializedContext}\n</DATA>`;

  if (input.template === 'qa') {
    const question = input.question?.trim();
    if (question === undefined || question.length === 0) throw new AppError('AI_PROMPT_INVALID');
    if (question.length > AI_CONFIG.limits.maxQuestionChars)
      throw new AppError('AI_PROMPT_INVALID');
    const guard = options.guardConfig ?? GUARD_CONFIG;
    if (checkAdviceQuestion(question, guard).blocked) throw new AppError('AI_PROMPT_BLOCKED');
    finalText += `\n<QUESTION>\n${stripBlockDelimiters(question)}\n</QUESTION>`;
  } else if (input.question !== undefined) {
    throw new AppError('AI_PROMPT_INVALID');
  }

  contents.push({ role: 'user', parts: [{ text: finalText }] });
  return {
    systemInstruction: {
      parts: [{ text: promptTexts.system }],
    },
    contents,
  };
}

export function guardCompletedAnswer(
  text: string,
  mode: 'warn' | 'block' = AI_CONFIG.guard.mode,
  guard: GuardConfig = GUARD_CONFIG,
): GuardCheck {
  return checkAdviceOutput(text, mode, guard);
}

export interface GuardedStreamResult {
  blocked: boolean;
  warning: boolean;
  text: string;
  guardText: string | null;
}

export async function streamGuardedAnswer(
  client: GeminiClient,
  request: GeminiGenerateContentRequest,
  options: Omit<GeminiStreamOptions, 'onChunk'>,
  mode: 'warn' | 'block' = AI_CONFIG.guard.mode,
  guard: GuardConfig = GUARD_CONFIG,
  onChunk?: GeminiStreamOptions['onChunk'],
): Promise<GuardedStreamResult> {
  let accumulated = '';
  try {
    await client.streamGenerateContent(request, {
      ...options,
      onChunk: async (chunk) => {
        accumulated += chunk.text;
        const check = checkAdviceOutput(accumulated, mode, guard);
        if (check.blocked) throw new AppError('AI_OUTPUT_BLOCKED');
        await onChunk?.(chunk);
      },
    } satisfies GeminiStreamOptions);
    const finalCheck = checkAdviceOutput(accumulated, mode, guard);
    return {
      blocked: false,
      warning: finalCheck.warning,
      text: accumulated,
      guardText: finalCheck.warning ? OUTPUT_WARNING_TEXT : null,
    };
  } catch (error) {
    if (error instanceof AppError && error.code === 'AI_OUTPUT_BLOCKED') {
      return {
        blocked: true,
        warning: false,
        text: OUTPUT_BLOCKED_TEXT,
        guardText: null,
      };
    }
    throw error;
  }
}
