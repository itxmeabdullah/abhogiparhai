import { GoogleGenAI } from '@google/genai';
import { MODEL_CONFIG, getConfiguredModelIds } from '../src/config/models.ts';
import type { ModelVerificationStatus } from '../src/types/domain.ts';
import {
  createRequestDeadline,
  createUpstreamTimeoutError,
  type RequestDeadline,
} from './deadline.ts';
import { getServerEnv } from './env.ts';
import { ApiHttpError } from './http.ts';
import type { ApiLogContext } from './logger.ts';

export const BUSY_FRIENDLY_MESSAGE =
  'Ab Hogi Parhai is busy right now — your question credit was not used. Try again in a minute.';

export const RETRY_BASE_BACKOFFS_MS = [600, 1500] as const;
export const MAX_TRANSIENT_RETRIES = 2;
export const MIN_POST_BACKOFF_BUDGET_MS = 4_000;

let cachedVerification: ModelVerificationStatus = {
  checked: false,
  geminiConfigured: false,
  verifiedModels: [],
  missingModels: [],
  activeEmbeddingModel: MODEL_CONFIG.embeddingModel,
  activeQaFallbackModel: null,
  activeQuizFallbackModel: null,
  error: null,
};

export function createGeminiClient(): GoogleGenAI {
  const { geminiApiKey } = getServerEnv();
  if (!geminiApiKey || geminiApiKey === 'MY_GEMINI_API_KEY') {
    throw new ApiHttpError(
      503,
      'GEMINI_KEY_MISSING',
      'GEMINI_API_KEY is missing on the server. Add a valid Gemini API key in your environment settings.',
      false,
    );
  }

  return new GoogleGenAI({
    apiKey: geminiApiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeModelName(rawName: string): string {
  return rawName.replace(/^models\//, '').trim();
}

export async function verifyConfiguredModelsOnStartup(): Promise<ModelVerificationStatus> {
  const { geminiApiKey } = getServerEnv();
  if (!geminiApiKey || geminiApiKey === 'MY_GEMINI_API_KEY') {
    cachedVerification = {
      checked: true,
      geminiConfigured: false,
      verifiedModels: [],
      missingModels: getConfiguredModelIds(),
      activeEmbeddingModel: MODEL_CONFIG.embeddingModel,
      activeQaFallbackModel: null,
      activeQuizFallbackModel: null,
      error: 'GEMINI_API_KEY is not set in the server environment.',
    };
    console.warn(
      '[Ab Hogi Parhai] GEMINI_API_KEY is missing. Model verification skipped; Q&A, OCR, and embedding endpoints will return explicit configuration errors.',
    );
    return cachedVerification;
  }

  try {
    const ai = createGeminiClient();
    const available = new Set<string>();
    const pager = await ai.models.list();
    for await (const model of pager) {
      if (model.name) {
        available.add(normalizeModelName(model.name));
      }
    }

    const activeEmbeddingModel = available.has(MODEL_CONFIG.embeddingModel)
      ? MODEL_CONFIG.embeddingModel
      : available.has(MODEL_CONFIG.embeddingFallbackModel)
        ? MODEL_CONFIG.embeddingFallbackModel
        : MODEL_CONFIG.embeddingModel;

    const activeQaFallbackModel = available.has(MODEL_CONFIG.qaFallbackModel)
      ? MODEL_CONFIG.qaFallbackModel
      : null;
    const activeQuizFallbackModel = available.has(MODEL_CONFIG.quizFallbackModel)
      ? MODEL_CONFIG.quizFallbackModel
      : null;

    const configured = getConfiguredModelIds();
    const verifiedModels: string[] = [];
    const missingModels: string[] = [];

    for (const id of configured) {
      if (available.has(id)) {
        verifiedModels.push(id);
      } else if (
        id === MODEL_CONFIG.embeddingModel &&
        available.has(MODEL_CONFIG.embeddingFallbackModel)
      ) {
        verifiedModels.push(MODEL_CONFIG.embeddingFallbackModel);
        console.warn(
          `[Ab Hogi Parhai] Configured embedding model "${MODEL_CONFIG.embeddingModel}" was not in models.list(); using verified model "${MODEL_CONFIG.embeddingFallbackModel}".`,
        );
      } else {
        missingModels.push(id);
      }
    }

    if (missingModels.length > 0) {
      console.warn(
        `[Ab Hogi Parhai] Warning: configured Gemini model ID(s) not returned by models.list(): ${missingModels.join(', ')}. Update src/config/models.ts if calls fail.`,
      );
    } else {
      console.info(
        `[Ab Hogi Parhai] Verified Gemini models via models.list(): ${verifiedModels.join(', ')}`,
      );
    }

    if (!activeQaFallbackModel || !activeQuizFallbackModel) {
      console.warn(
        `[Ab Hogi Parhai] Fallback model(s) unavailable in models.list(); fallback disabled for ${[
          !activeQaFallbackModel ? `qa (${MODEL_CONFIG.qaFallbackModel})` : null,
          !activeQuizFallbackModel ? `quiz (${MODEL_CONFIG.quizFallbackModel})` : null,
        ]
          .filter(Boolean)
          .join(', ')}.`,
      );
    } else {
      console.info(
        `[Ab Hogi Parhai] Verified Gemini fallback models: qa=${activeQaFallbackModel}, quiz=${activeQuizFallbackModel}`,
      );
    }

    cachedVerification = {
      checked: true,
      geminiConfigured: true,
      verifiedModels,
      missingModels,
      activeEmbeddingModel,
      activeQaFallbackModel,
      activeQuizFallbackModel,
      error: null,
    };
    return cachedVerification;
  } catch (err: unknown) {
    const classified = classifyGeminiError(err);
    console.warn(
      `[Ab Hogi Parhai] Could not verify models via models.list(): ${classified.message}`,
    );
    cachedVerification = {
      checked: true,
      geminiConfigured: true,
      verifiedModels: [],
      missingModels: [],
      activeEmbeddingModel: MODEL_CONFIG.embeddingModel,
      activeQaFallbackModel: null,
      activeQuizFallbackModel: null,
      error: classified.message,
    };
    return cachedVerification;
  }
}

export function getModelVerificationStatus(): ModelVerificationStatus {
  return cachedVerification;
}

export function getActiveEmbeddingModel(): string {
  return cachedVerification.activeEmbeddingModel || MODEL_CONFIG.embeddingModel;
}

export function getActiveQaFallbackModel(): string | null {
  return cachedVerification.activeQaFallbackModel ?? null;
}

export function getActiveQuizFallbackModel(): string | null {
  return cachedVerification.activeQuizFallbackModel ?? null;
}

export interface RetryDecisionInput {
  status: number | null;
  remainingMs: number;
  /** 0-based count of retries already performed (0 before 1st retry, 1 before 2nd retry). */
  attempt: number;
  retryHintMs?: number | null;
  /** Optional random factor in [0, 1) for deterministic jitter in tests. */
  jitterRandom?: number;
}

export type RetryDecision =
  | { action: 'retry'; delayMs: number }
  | { action: 'stop'; reason: 'non_retryable' | 'max_attempts' | 'insufficient_budget' };

/**
 * Pure retry-decision function for transient Gemini 429 / 503 failures.
 * Never retries 400/401/403/404 or non-429/503 statuses.
 * Applies jittered backoff (~600ms, then ~1500ms) or a Retry-After / retryDelay
 * hint if provided, and only retries when remainingMs > delayMs + 4000ms.
 */
export function decideGeminiRetry(input: RetryDecisionInput): RetryDecision {
  if (input.status !== 429 && input.status !== 503) {
    return { action: 'stop', reason: 'non_retryable' };
  }

  if (input.attempt < 0 || input.attempt >= MAX_TRANSIENT_RETRIES) {
    return { action: 'stop', reason: 'max_attempts' };
  }

  const baseMs =
    RETRY_BASE_BACKOFFS_MS[input.attempt] ??
    RETRY_BASE_BACKOFFS_MS[RETRY_BASE_BACKOFFS_MS.length - 1];
  const rand =
    typeof input.jitterRandom === 'number' && Number.isFinite(input.jitterRandom)
      ? Math.min(0.9999, Math.max(0, input.jitterRandom))
      : Math.random();
  // ±20% jitter around base backoff (~480-720ms, then ~1200-1800ms)
  const jitteredMs = Math.round(baseMs * (0.8 + 0.4 * rand));

  const hasValidHint =
    typeof input.retryHintMs === 'number' &&
    Number.isFinite(input.retryHintMs) &&
    input.retryHintMs > 0;
  const delayMs = hasValidHint ? Math.round(input.retryHintMs!) : jitteredMs;

  if (input.remainingMs > delayMs + MIN_POST_BACKOFF_BUDGET_MS) {
    return { action: 'retry', delayMs };
  }

  return { action: 'stop', reason: 'insufficient_budget' };
}

export interface FallbackSelectionInput {
  primaryModel: string;
  verifiedFallbackModel: string | null;
  primary503Count: number;
  fallbackAlreadyTried: boolean;
  remainingMs: number;
}

/**
 * Pure fallback model selector.
 * Switches to the verified lighter fallback model once after the primary fails
 * with 503 twice, provided enough request deadline budget remains.
 */
export function selectFallbackModel(input: FallbackSelectionInput): string | null {
  if (!input.verifiedFallbackModel) return null;
  if (input.verifiedFallbackModel === input.primaryModel) return null;
  if (input.primary503Count < 2) return null;
  if (input.fallbackAlreadyTried) return null;
  if (input.remainingMs <= MIN_POST_BACKOFF_BUDGET_MS) return null;
  return input.verifiedFallbackModel;
}

function parseRetryAfterHeader(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const asSeconds = Number(trimmed);
  if (Number.isFinite(asSeconds) && asSeconds > 0) {
    return Math.round(asSeconds * 1000);
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - Date.now();
    return delta > 0 ? Math.round(delta) : null;
  }
  return null;
}

function parseDurationStringMs(raw: string): number | null {
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s)$/i);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = (match[2] ?? 's').toLowerCase();
  return unit === 'ms' ? Math.round(value) : Math.round(value * 1000);
}

/**
 * Extracts a server-provided Retry-After header or Google RPC retryDelay hint
 * (in milliseconds) from a Gemini SDK error, if present.
 */
export function extractRetryHintMs(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;

  const maybeObj = err as {
    headers?: { get?: (name: string) => string | null } | Record<string, unknown>;
    response?: {
      headers?: { get?: (name: string) => string | null } | Record<string, unknown>;
    };
  };

  const headerSources = [maybeObj.headers, maybeObj.response?.headers];
  for (const src of headerSources) {
    if (!src) continue;
    let rawHeader: string | null = null;
    if (typeof (src as { get?: unknown }).get === 'function') {
      rawHeader = (src as { get: (name: string) => string | null }).get('retry-after');
    } else if (typeof src === 'object') {
      for (const [k, v] of Object.entries(src)) {
        if (k.toLowerCase() === 'retry-after' && typeof v === 'string') {
          rawHeader = v;
          break;
        }
      }
    }
    if (rawHeader) {
      const parsed = parseRetryAfterHeader(rawHeader);
      if (parsed !== null) return parsed;
    }
  }

  const rawText = err instanceof Error ? err.message : String(err);
  const retryDelayMatch = rawText.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?(?:ms|s))"/i);
  if (retryDelayMatch?.[1]) {
    const parsed = parseDurationStringMs(retryDelayMatch[1]);
    if (parsed !== null) return parsed;
  }

  const textHintMatch = rawText.match(/retry in\s+(\d+(?:\.\d+)?)\s*(ms|s)\b/i);
  if (textHintMatch?.[1] && textHintMatch?.[2]) {
    const parsed = parseDurationStringMs(`${textHintMatch[1]}${textHintMatch[2]}`);
    if (parsed !== null) return parsed;
  }

  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Executes an async SDK call with a hard deadline budget (remaining request time
 * minus the refund/DB safety margin). Passes an AbortSignal so the underlying
 * @google/genai fetch is cancelled on timeout AND races a timer so hanging
 * calls always reject promptly with retryable 504 UPSTREAM_TIMEOUT.
 */
export async function runWithDeadline<T>(
  deadline: RequestDeadline,
  invoke: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const budgetMs = deadline.callBudgetMs();
  if (budgetMs <= 0) {
    throw createUpstreamTimeoutError();
  }

  const controller = new AbortController();
  let timedOut = false;
  let timerId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timerId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(createUpstreamTimeoutError());
    }, budgetMs);
  });

  const workPromise = invoke(controller.signal);
  // Prevent unhandled rejection if timeoutPromise settles first and workPromise later rejects on abort.
  workPromise.catch(() => {});

  try {
    return await Promise.race([workPromise, timeoutPromise]);
  } catch (err: unknown) {
    if (timedOut) {
      throw createUpstreamTimeoutError();
    }
    throw err;
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }
}

export type FallbackRole = 'qa' | 'quiz';

export interface GeminiCallOptions {
  fallbackRole?: FallbackRole;
  logCtx?: ApiLogContext;
}

async function resolveVerifiedFallback(
  role: FallbackRole,
  deadline: RequestDeadline,
): Promise<string | null> {
  if (!cachedVerification.checked && deadline.remainingMs() > MIN_POST_BACKOFF_BUDGET_MS + 1_500) {
    await verifyConfiguredModelsOnStartup();
  }
  return role === 'qa' ? getActiveQaFallbackModel() : getActiveQuizFallbackModel();
}

function getEffectiveRetryStatus(err: unknown): number | null {
  if (err instanceof ApiHttpError) {
    if (err.code === 'UPSTREAM_TIMEOUT') return 504;
    return err.status;
  }
  const { statusCode, statusText, cleanMessage } = extractGeminiErrorInfo(err);
  if (statusCode !== null) return statusCode;
  const combined = `${statusText} ${cleanMessage}`.toLowerCase();
  if (
    combined.includes('resource_exhausted') ||
    combined.includes('rate limit') ||
    combined.includes('too many requests') ||
    combined.includes('quota')
  ) {
    return 429;
  }
  if (
    combined.includes('unavailable') ||
    combined.includes('overloaded') ||
    combined.includes('high demand') ||
    combined.includes('temporarily unavailable')
  ) {
    return 503;
  }
  return null;
}

export async function executeWithRetryAndFallback<T>(params: {
  primaryModel: string;
  deadline: RequestDeadline;
  invoke: (model: string, signal: AbortSignal) => Promise<T>;
  resolveFallback?: () => Promise<string | null>;
  logCtx?: ApiLogContext;
  sleepFn?: (ms: number) => Promise<void>;
  jitterRandom?: number;
}): Promise<T> {
  const sleepFn = params.sleepFn ?? sleep;
  let currentModel = params.primaryModel;
  let primaryRetryAttempt = 0;
  let primary503Count = 0;
  let fallbackTried = false;
  let totalAttempt = 0;

  while (true) {
    totalAttempt += 1;
    if (params.logCtx) {
      params.logCtx.model = currentModel;
      params.logCtx.attempt = totalAttempt;
    }

    try {
      return await runWithDeadline(params.deadline, (signal) =>
        params.invoke(currentModel, signal),
      );
    } catch (err: unknown) {
      if (fallbackTried) {
        throw classifyGeminiError(err);
      }

      const status = getEffectiveRetryStatus(err);
      if (status === 503) {
        primary503Count += 1;
      }

      if (status === 503 && primary503Count >= 2 && params.resolveFallback) {
        const verifiedFallback = await params.resolveFallback();
        const fallbackModel = selectFallbackModel({
          primaryModel: params.primaryModel,
          verifiedFallbackModel: verifiedFallback,
          primary503Count,
          fallbackAlreadyTried: fallbackTried,
          remainingMs: params.deadline.remainingMs(),
        });

        if (fallbackModel) {
          currentModel = fallbackModel;
          fallbackTried = true;
          continue;
        }
      }

      const retryHintMs = extractRetryHintMs(err);
      const decision = decideGeminiRetry({
        status,
        remainingMs: params.deadline.remainingMs(),
        attempt: primaryRetryAttempt,
        retryHintMs,
        jitterRandom: params.jitterRandom,
      });

      if (decision.action === 'retry') {
        primaryRetryAttempt += 1;
        await sleepFn(decision.delayMs);
        continue;
      }

      throw classifyGeminiError(err);
    }
  }
}

export async function generateContentWithDeadline(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  deadline: RequestDeadline = createRequestDeadline(),
  options?: GeminiCallOptions,
): ReturnType<GoogleGenAI['models']['generateContent']> {
  const role = options?.fallbackRole;
  return executeWithRetryAndFallback({
    primaryModel: params.model,
    deadline,
    logCtx: options?.logCtx,
    resolveFallback: role ? () => resolveVerifiedFallback(role, deadline) : undefined,
    invoke: (model, signal) =>
      ai.models.generateContent({
        ...params,
        model,
        config: {
          ...params.config,
          abortSignal: signal,
        },
      }),
  });
}

export async function embedContentWithDeadline(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['embedContent']>[0],
  deadline: RequestDeadline = createRequestDeadline(),
  options?: Omit<GeminiCallOptions, 'fallbackRole'>,
): ReturnType<GoogleGenAI['models']['embedContent']> {
  return executeWithRetryAndFallback({
    primaryModel: params.model,
    deadline,
    logCtx: options?.logCtx,
    invoke: (model, signal) =>
      ai.models.embedContent({
        ...params,
        model,
        config: {
          ...params.config,
          abortSignal: signal,
        },
      }),
  });
}

interface ExtractedGeminiErrorInfo {
  statusCode: number | null;
  statusText: string;
  cleanMessage: string;
}

function extractGeminiErrorInfo(err: unknown): ExtractedGeminiErrorInfo {
  const raw = err instanceof Error ? err.message : String(err);
  let statusCode: number | null =
    typeof (err as { status?: unknown })?.status === 'number'
      ? (err as { status: number }).status
      : null;
  let statusText = '';
  let cleanMessage = raw.trim();

  // Attempt to parse raw JSON or embedded JSON inside SDK error strings
  const jsonStart = raw.indexOf('{');
  const jsonEnd = raw.lastIndexOf('}');
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart, jsonEnd + 1)) as {
        error?: { code?: unknown; status?: unknown; message?: unknown };
        code?: unknown;
        status?: unknown;
        message?: unknown;
      };
      const inner = parsed.error ?? parsed;
      if (typeof inner.code === 'number') {
        statusCode = inner.code;
      }
      if (typeof inner.status === 'string') {
        statusText = inner.status;
      }
      if (typeof inner.message === 'string' && inner.message.trim().length > 0) {
        cleanMessage = inner.message.trim();
        // Unwrap double-encoded JSON error message if present
        if (cleanMessage.startsWith('{') && cleanMessage.endsWith('}')) {
          try {
            const nested = JSON.parse(cleanMessage) as {
              error?: { code?: unknown; status?: unknown; message?: unknown };
            };
            if (typeof nested.error?.code === 'number') statusCode = nested.error.code;
            if (typeof nested.error?.status === 'string') statusText = nested.error.status;
            if (typeof nested.error?.message === 'string') {
              cleanMessage = nested.error.message.trim();
            }
          } catch {
            // Keep first-level cleanMessage
          }
        }
      }
    } catch {
      // Not valid JSON; keep raw message
    }
  }

  return { statusCode, statusText, cleanMessage };
}

export function classifyGeminiError(err: unknown): ApiHttpError {
  if (err instanceof ApiHttpError) {
    return err;
  }

  const { statusCode, statusText, cleanMessage } = extractGeminiErrorInfo(err);
  const combined = `${statusCode ?? ''} ${statusText} ${cleanMessage}`.toLowerCase();

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    combined.includes('api_key_invalid') ||
    combined.includes('api key not valid') ||
    combined.includes('permission_denied')
  ) {
    return new ApiHttpError(
      401,
      'GEMINI_KEY_INVALID',
      'The server Gemini API key is invalid or lacks permission. Please verify GEMINI_API_KEY in server environment settings.',
      false,
    );
  }

  if (
    statusCode === 429 ||
    combined.includes('resource_exhausted') ||
    combined.includes('quota') ||
    combined.includes('rate limit') ||
    combined.includes('too many requests')
  ) {
    return new ApiHttpError(429, 'RATE_LIMIT', BUSY_FRIENDLY_MESSAGE, true);
  }

  if (
    statusCode === 503 ||
    statusCode === 504 ||
    combined.includes('unavailable') ||
    combined.includes('overloaded') ||
    combined.includes('high demand') ||
    combined.includes('temporarily unavailable')
  ) {
    return new ApiHttpError(503, 'UPSTREAM_ERROR', BUSY_FRIENDLY_MESSAGE, true);
  }

  if (statusCode === 404 || combined.includes('not_found')) {
    return new ApiHttpError(
      502,
      'UPSTREAM_ERROR',
      'Configured Gemini model ID was not found by the API. Check src/config/models.ts against models.list().',
      false,
    );
  }

  const safeSummary =
    cleanMessage.startsWith('{') || cleanMessage.length === 0
      ? 'The AI service returned an unexpected error. Please retry in a moment.'
      : cleanMessage.slice(0, 180);

  return new ApiHttpError(
    502,
    'UPSTREAM_ERROR',
    `Gemini request failed: ${safeSummary}`,
    true,
  );
}
