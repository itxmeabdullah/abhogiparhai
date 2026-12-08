import { MODEL_CONFIG } from '../src/config/models.ts';
import { createRequestDeadline, type RequestDeadline } from './deadline.ts';
import {
  classifyGeminiError,
  createGeminiClient,
  embedContentWithDeadline,
  getActiveEmbeddingModel,
} from './gemini.ts';
import { ApiHttpError } from './http.ts';
import type { ApiLogContext } from './logger.ts';

function l2Normalize(values: readonly number[]): number[] {
  let sumSq = 0;
  for (const v of values) {
    sumSq += v * v;
  }
  if (sumSq === 0) {
    return [...values];
  }
  const norm = Math.sqrt(sumSq);
  return values.map((v) => v / norm);
}

export function toPgVectorLiteral(values: readonly number[]): string {
  return `[${values.map((v) => (Number.isFinite(v) ? v.toFixed(7) : '0')).join(',')}]`;
}

export async function embedTexts(
  texts: readonly string[],
  deadline: RequestDeadline = createRequestDeadline(),
  logCtx?: ApiLogContext,
): Promise<string[]> {
  if (texts.length === 0) return [];

  const ai = createGeminiClient();
  const model = getActiveEmbeddingModel();

  try {
    const result = await embedContentWithDeadline(
      ai,
      {
        model,
        contents: [...texts],
        config: {
          outputDimensionality: MODEL_CONFIG.embeddingDimensions,
        },
      },
      deadline,
      { logCtx },
    );

    const embeddings = result.embeddings ?? [];
    if (embeddings.length !== texts.length) {
      throw new ApiHttpError(
        502,
        'UPSTREAM_ERROR',
        `Embedding response count mismatch (expected ${texts.length}, received ${embeddings.length}).`,
        true,
      );
    }

    return embeddings.map((item) => {
      const values = item.values ?? [];
      if (values.length !== MODEL_CONFIG.embeddingDimensions) {
        throw new ApiHttpError(
          502,
          'UPSTREAM_ERROR',
          `Unexpected embedding vector dimension (${values.length}, expected ${MODEL_CONFIG.embeddingDimensions}).`,
          false,
        );
      }
      return toPgVectorLiteral(l2Normalize(values));
    });
  } catch (err: unknown) {
    throw classifyGeminiError(err);
  }
}
