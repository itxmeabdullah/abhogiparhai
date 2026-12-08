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

let cachedVerification: ModelVerificationStatus = {
  checked: false,
  geminiConfigured: false,
  verifiedModels: [],
  missingModels: [],
  activeEmbeddingModel: MODEL_CONFIG.embeddingModel,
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

    cachedVerification = {
      checked: true,
      geminiConfigured: true,
      verifiedModels,
      missingModels,
      activeEmbeddingModel,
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

export async function generateContentWithDeadline(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  deadline: RequestDeadline = createRequestDeadline(),
): ReturnType<GoogleGenAI['models']['generateContent']> {
  return runWithDeadline(deadline, (signal) =>
    ai.models.generateContent({
      ...params,
      config: {
        ...params.config,
        abortSignal: signal,
      },
    }),
  );
}

export async function embedContentWithDeadline(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['embedContent']>[0],
  deadline: RequestDeadline = createRequestDeadline(),
): ReturnType<GoogleGenAI['models']['embedContent']> {
  return runWithDeadline(deadline, (signal) =>
    ai.models.embedContent({
      ...params,
      config: {
        ...params.config,
        abortSignal: signal,
      },
    }),
  );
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
      ? ((err as { status: number }).status)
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
    return new ApiHttpError(
      429,
      'RATE_LIMIT',
      'Gemini API rate limit reached (429). Please wait a few seconds and click Retry.',
      true,
    );
  }

  if (
    statusCode === 503 ||
    statusCode === 504 ||
    combined.includes('unavailable') ||
    combined.includes('overloaded') ||
    combined.includes('high demand') ||
    combined.includes('temporarily unavailable')
  ) {
    return new ApiHttpError(
      503,
      'UPSTREAM_ERROR',
      'Gemini is experiencing high demand right now (503). Please wait a few seconds and click Retry.',
      true,
    );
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
