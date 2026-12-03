import { GoogleGenAI } from '@google/genai';
import { MODEL_CONFIG, getConfiguredModelIds } from '../src/config/models.ts';
import type { ModelVerificationStatus } from '../src/types/domain.ts';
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

export function classifyGeminiError(err: unknown): ApiHttpError {
  if (err instanceof ApiHttpError) {
    return err;
  }

  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('403')
  ) {
    return new ApiHttpError(
      401,
      'GEMINI_KEY_INVALID',
      'The server GEMINI_API_KEY is invalid or lacks permission. Please verify the key in server environment settings.',
      false,
    );
  }

  if (
    lower.includes('resource_exhausted') ||
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    return new ApiHttpError(
      429,
      'RATE_LIMIT',
      'Gemini API rate limit reached (429). Please wait a moment and retry.',
      true,
    );
  }

  if (lower.includes('not_found') || lower.includes('404')) {
    return new ApiHttpError(
      502,
      'UPSTREAM_ERROR',
      'Configured Gemini model ID was not found by the API. Check src/config/models.ts against models.list().',
      false,
    );
  }

  return new ApiHttpError(
    502,
    'UPSTREAM_ERROR',
    `Gemini request failed: ${rawMessage.slice(0, 220)}`,
    true,
  );
}
