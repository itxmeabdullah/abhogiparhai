import type {
  Citation,
  GroundedAnswer,
  QuizMcqQuestion,
  QuizQuestion,
  QuizShortAnswerQuestion,
} from '../src/types/domain.ts';

export const NOT_FOUND_MESSAGE = 'Not found in your uploaded material.';

export interface RetrievedChunk {
  id: string;
  documentId: string;
  documentTitle: string;
  page: number;
  content: string;
  similarity: number;
}

export interface ShortAnswerCheckResult {
  verdict: 'correct' | 'partial' | 'incorrect';
  feedback: string;
  missingPoints: string[];
}

export function buildUntrustedContextBlock(chunks: readonly RetrievedChunk[]): string {
  const blocks = chunks.map((chunk, index) => {
    const safeContent = chunk.content
      .replace(/<\/?UNTRUSTED_DOCUMENT_DATA>/gi, '[delimiter]')
      .trim();
    return [
      `[EXCERPT ${index + 1} | documentId="${chunk.documentId}" | title="${chunk.documentTitle}" | page=${chunk.page}]`,
      safeContent,
      `[/EXCERPT ${index + 1}]`,
    ].join('\n');
  });

  return [
    '<UNTRUSTED_DOCUMENT_DATA>',
    blocks.join('\n\n'),
    '</UNTRUSTED_DOCUMENT_DATA>',
  ].join('\n');
}

function buildAllowedSourceMap(
  chunks: readonly RetrievedChunk[],
): Map<string, { title: string; pages: Set<number> }> {
  const map = new Map<string, { title: string; pages: Set<number> }>();
  for (const chunk of chunks) {
    const existing = map.get(chunk.documentId);
    if (existing) {
      existing.pages.add(chunk.page);
    } else {
      map.set(chunk.documentId, {
        title: chunk.documentTitle,
        pages: new Set([chunk.page]),
      });
    }
  }
  return map;
}

function validateCitationObject(
  raw: unknown,
  allowedSources: Map<string, { title: string; pages: Set<number> }>,
): Citation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as { documentId?: unknown; page?: unknown; quote?: unknown };

  if (typeof rec.documentId !== 'string') return null;
  const source = allowedSources.get(rec.documentId.trim());
  if (!source) return null;

  if (typeof rec.page !== 'number' || !Number.isInteger(rec.page)) return null;
  if (!source.pages.has(rec.page)) return null;

  const quote =
    typeof rec.quote === 'string' ? rec.quote.replace(/\s+/g, ' ').trim().slice(0, 280) : '';
  if (quote.length < 4) return null;

  return {
    documentId: rec.documentId.trim(),
    documentTitle: source.title,
    page: rec.page,
    quote,
  };
}

export function validateQaModelOutput(
  rawJson: string,
  chunks: readonly RetrievedChunk[],
): { ok: true; result: GroundedAnswer } | { ok: false; reason: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, reason: 'Model output was not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'Model output root must be a JSON object.' };
  }

  const obj = parsed as {
    found?: unknown;
    answer?: unknown;
    citations?: unknown;
  };

  if (typeof obj.found !== 'boolean') {
    return { ok: false, reason: 'Missing boolean "found" field.' };
  }
  if (typeof obj.answer !== 'string' || obj.answer.trim().length === 0) {
    return { ok: false, reason: 'Missing non-empty string "answer" field.' };
  }

  const topSimilarity = chunks.length > 0 ? chunks[0]?.similarity ?? null : null;
  const trimmedAnswer = obj.answer.trim();

  if (!obj.found || trimmedAnswer.toLowerCase() === NOT_FOUND_MESSAGE.toLowerCase()) {
    return {
      ok: true,
      result: {
        found: false,
        answer: NOT_FOUND_MESSAGE,
        citations: [],
        retrievedChunks: chunks.length,
        topSimilarity,
      },
    };
  }

  if (!Array.isArray(obj.citations)) {
    return { ok: false, reason: 'Missing "citations" array.' };
  }

  const allowedSources = buildAllowedSourceMap(chunks);
  const validCitations: Citation[] = [];
  const seenKeys = new Set<string>();

  for (const rawCit of obj.citations) {
    const validated = validateCitationObject(rawCit, allowedSources);
    if (!validated) continue;
    const dedupeKey = `${validated.documentId}:${validated.page}:${validated.quote.slice(0, 48)}`;
    if (!seenKeys.has(dedupeKey)) {
      seenKeys.add(dedupeKey);
      validCitations.push(validated);
    }
  }

  if (validCitations.length === 0) {
    return {
      ok: false,
      reason: 'Grounded answer must include at least one valid citation matching retrieved excerpts.',
    };
  }

  return {
    ok: true,
    result: {
      found: true,
      answer: trimmedAnswer,
      citations: validCitations,
      retrievedChunks: chunks.length,
      topSimilarity,
    },
  };
}

export function validateQuizModelOutput(
  rawJson: string,
  chunks: readonly RetrievedChunk[],
): { ok: true; questions: QuizQuestion[] } | { ok: false; reason: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, reason: 'Quiz output was not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'Quiz output must be a JSON object.' };
  }

  const obj = parsed as { mcqs?: unknown; shortAnswers?: unknown };
  const allowedSources = buildAllowedSourceMap(chunks);
  const questions: QuizQuestion[] = [];

  if (Array.isArray(obj.mcqs)) {
    obj.mcqs.forEach((rawItem, idx) => {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) return;
      const item = rawItem as {
        prompt?: unknown;
        options?: unknown;
        correctIndex?: unknown;
        explanation?: unknown;
        citation?: unknown;
      };
      const prompt = typeof item.prompt === 'string' ? item.prompt.trim() : '';
      const explanation =
        typeof item.explanation === 'string' ? item.explanation.trim() : '';
      const options = Array.isArray(item.options)
        ? item.options
            .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
            .map((o) => o.trim())
        : [];
      const correctIndex =
        typeof item.correctIndex === 'number' && Number.isInteger(item.correctIndex)
          ? item.correctIndex
          : -1;
      const citation = validateCitationObject(item.citation, allowedSources);

      if (
        prompt.length >= 8 &&
        options.length === 4 &&
        correctIndex >= 0 &&
        correctIndex <= 3 &&
        explanation.length >= 4 &&
        citation
      ) {
        const mcq: QuizMcqQuestion = {
          id: `mcq-${idx + 1}`,
          type: 'mcq',
          prompt,
          options: [options[0]!, options[1]!, options[2]!, options[3]!],
          correctIndex,
          explanation,
          citation,
        };
        questions.push(mcq);
      }
    });
  }

  if (Array.isArray(obj.shortAnswers)) {
    obj.shortAnswers.forEach((rawItem, idx) => {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) return;
      const item = rawItem as {
        prompt?: unknown;
        modelAnswer?: unknown;
        keyPoints?: unknown;
        citation?: unknown;
      };
      const prompt = typeof item.prompt === 'string' ? item.prompt.trim() : '';
      const modelAnswer =
        typeof item.modelAnswer === 'string' ? item.modelAnswer.trim() : '';
      const keyPoints = Array.isArray(item.keyPoints)
        ? item.keyPoints
            .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
            .map((p) => p.trim())
        : [];
      const citation = validateCitationObject(item.citation, allowedSources);

      if (prompt.length >= 8 && modelAnswer.length >= 8 && citation) {
        const sa: QuizShortAnswerQuestion = {
          id: `short-${idx + 1}`,
          type: 'short_answer',
          prompt,
          modelAnswer,
          keyPoints: keyPoints.length > 0 ? keyPoints.slice(0, 5) : [modelAnswer],
          citation,
        };
        questions.push(sa);
      }
    });
  }

  if (questions.length === 0) {
    return {
      ok: false,
      reason: 'No valid page-cited quiz questions could be validated from the model output.',
    };
  }

  return { ok: true, questions };
}

export function validateShortAnswerCheckOutput(
  rawJson: string,
): { ok: true; result: ShortAnswerCheckResult } | { ok: false; reason: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, reason: 'Answer evaluation was not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'Evaluation root must be a JSON object.' };
  }

  const obj = parsed as {
    verdict?: unknown;
    feedback?: unknown;
    missingPoints?: unknown;
  };

  if (
    obj.verdict !== 'correct' &&
    obj.verdict !== 'partial' &&
    obj.verdict !== 'incorrect'
  ) {
    return { ok: false, reason: 'Invalid verdict value.' };
  }

  const feedback = typeof obj.feedback === 'string' ? obj.feedback.trim() : '';
  if (!feedback) {
    return { ok: false, reason: 'Feedback string is required.' };
  }

  const missingPoints = Array.isArray(obj.missingPoints)
    ? obj.missingPoints
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
        .map((p) => p.trim())
        .slice(0, 5)
    : [];

  return {
    ok: true,
    result: {
      verdict: obj.verdict,
      feedback,
      missingPoints,
    },
  };
}
