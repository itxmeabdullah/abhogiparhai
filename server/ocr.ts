import { ThinkingLevel, Type } from '@google/genai';
import { MODEL_CONFIG } from '../src/config/models.ts';
import { normalizeExtractedText } from '../src/lib/chunking.ts';
import { createRequestDeadline, type RequestDeadline } from './deadline.ts';
import {
  classifyGeminiError,
  createGeminiClient,
  generateContentWithDeadline,
} from './gemini.ts';
import { ApiHttpError } from './http.ts';
import type { ApiLogContext } from './logger.ts';

export interface OcrPageImageInput {
  page: number;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  base64: string;
}

export interface OcrPageResult {
  page: number;
  text: string;
}

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_PAGES_PER_OCR_CALL = 3;
const MAX_TOTAL_BASE64_CHARS = 3_600_000; // Strictly under 4MB JSON limit

export function validateOcrInputs(pages: readonly OcrPageImageInput[]): void {
  if (pages.length === 0) {
    throw new ApiHttpError(400, 'BAD_REQUEST', 'Provide at least one scanned page image.', false);
  }
  if (pages.length > MAX_PAGES_PER_OCR_CALL) {
    throw new ApiHttpError(
      400,
      'BAD_REQUEST',
      `OCR supports at most ${MAX_PAGES_PER_OCR_CALL} scanned pages per request.`,
      false,
    );
  }

  let totalBase64 = 0;
  for (const item of pages) {
    if (!Number.isInteger(item.page) || item.page < 1) {
      throw new ApiHttpError(400, 'BAD_REQUEST', 'Invalid OCR page number.', false);
    }
    if (!ALLOWED_MIME_TYPES.has(item.mimeType)) {
      throw new ApiHttpError(
        400,
        'BAD_REQUEST',
        `Unsupported OCR image MIME type: ${item.mimeType}.`,
        false,
      );
    }
    if (!item.base64 || item.base64.length < 32) {
      throw new ApiHttpError(
        400,
        'BAD_REQUEST',
        `Empty image payload for page ${item.page}.`,
        false,
      );
    }
    totalBase64 += item.base64.length;
  }

  if (totalBase64 > MAX_TOTAL_BASE64_CHARS) {
    throw new ApiHttpError(
      413,
      'BAD_REQUEST',
      'OCR image batch exceeds payload limit. Send fewer pages per batch.',
      false,
    );
  }
}

export async function ocrScannedPages(
  pages: readonly OcrPageImageInput[],
  deadline: RequestDeadline = createRequestDeadline(),
  logCtx?: ApiLogContext,
): Promise<OcrPageResult[]> {
  if (pages.length === 0) return [];
  validateOcrInputs(pages);

  const ai = createGeminiClient();
  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [
    {
      text: [
        'Transcribe ALL readable text, headings, tables, formulas, and bullet points from each scanned study page below.',
        'Rules:',
        '- Transcribe ONLY text visible on the page. Never invent or infer missing facts.',
        '- Preserve equation structure and bullet points cleanly in plain text.',
        '- If a page is genuinely blank or unreadable, return an empty string for that page.',
        '- Return JSON matching the requested schema with one entry per provided page number.',
      ].join('\n'),
    },
  ];

  for (const item of pages) {
    parts.push({ text: `--- PAGE ${item.page} ---` });
    parts.push({
      inlineData: {
        mimeType: item.mimeType,
        data: item.base64,
      },
    });
  }

  try {
    const response = await generateContentWithDeadline(
      ai,
      {
        model: MODEL_CONFIG.ocrModel,
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              pages: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    page: { type: Type.INTEGER },
                    text: { type: Type.STRING },
                  },
                  required: ['page', 'text'],
                },
              },
            },
            required: ['pages'],
          },
        },
      },
      deadline,
      { logCtx },
    );

    const raw = (response.text ?? '').trim();
    if (!raw) {
      throw new ApiHttpError(
        502,
        'UPSTREAM_ERROR',
        'Gemini OCR returned an empty response. Please retry.',
        true,
      );
    }

    const parsed = JSON.parse(raw) as {
      pages?: Array<{ page?: unknown; text?: unknown }>;
    };
    const byPage = new Map<number, string>();
    for (const row of parsed.pages ?? []) {
      if (typeof row.page === 'number' && typeof row.text === 'string') {
        byPage.set(row.page, normalizeExtractedText(row.text));
      }
    }

    return pages.map((item) => ({
      page: item.page,
      text: byPage.get(item.page) ?? '',
    }));
  } catch (err: unknown) {
    throw classifyGeminiError(err);
  }
}
