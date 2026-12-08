/**
 * Single source of truth for Gemini model IDs across server routes.
 * Verified at server startup via ai.models.list(); never invent or hardcode
 * retired model names elsewhere in the codebase.
 */

export interface ModelConfig {
  readonly qaModel: string;
  readonly qaFallbackModel: string;
  readonly quizModel: string;
  readonly quizFallbackModel: string;
  readonly ocrModel: string;
  readonly embeddingModel: string;
  readonly embeddingFallbackModel: string;
  readonly embeddingDimensions: number;
}

export const MODEL_CONFIG: ModelConfig = {
  qaModel: 'gemini-4-hydrogen',
  qaFallbackModel: 'gemini-3.5-flash-lite',
  quizModel: 'gemini-4-hydrogen',
  quizFallbackModel: 'gemini-3.5-flash-lite',
  ocrModel: 'gemini-4-hydrogen',
  embeddingModel: 'gemini-embedding-001',
  embeddingFallbackModel: 'gemini-embedding-2',
  embeddingDimensions: 768,
};

export function getConfiguredModelIds(): string[] {
  return Array.from(
    new Set([
      MODEL_CONFIG.qaModel,
      MODEL_CONFIG.quizModel,
      MODEL_CONFIG.ocrModel,
      MODEL_CONFIG.embeddingModel,
    ]),
  );
}
