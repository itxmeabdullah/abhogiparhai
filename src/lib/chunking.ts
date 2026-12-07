export interface PageExtractionInput {
  page: number;
  text: string;
}

export interface TextChunkInput {
  page: number;
  chunkIndex: number;
  content: string;
}

export interface ChunkUploadBatch {
  chunks: TextChunkInput[];
  pageTexts: Record<string, string>;
  approxBytes: number;
}

export const MIN_TEXT_CHARS_PER_PAGE = 25;
export const DEFAULT_CHUNK_SIZE = 950;
export const DEFAULT_CHUNK_OVERLAP = 150;
// Keep every chunk-upload request well under Netlify's 6MB payload cap and within function timeout.
export const MAX_UPLOAD_BATCH_BYTES = 450_000;
export const MAX_CHUNKS_PER_BATCH = 20;
export const MAX_OCR_PAGES_PER_BATCH = 1;

export function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function isScannedPageText(rawText: string): boolean {
  const normalized = normalizeExtractedText(rawText);
  const alphaNum = normalized.replace(/[^a-zA-Z0-9\u0600-\u06FF]/g, '');
  return alphaNum.length < MIN_TEXT_CHARS_PER_PAGE;
}

export function chunkPageText(
  page: number,
  rawText: string,
  chunkSize = DEFAULT_CHUNK_SIZE,
  overlap = DEFAULT_CHUNK_OVERLAP,
): TextChunkInput[] {
  const text = normalizeExtractedText(rawText);
  if (text.length === 0) return [];

  const safeChunkSize = Math.max(200, chunkSize);
  const safeOverlap = Math.min(Math.max(0, overlap), Math.floor(safeChunkSize / 3));

  if (text.length <= safeChunkSize) {
    return [{ page, chunkIndex: 0, content: text }];
  }

  const chunks: TextChunkInput[] = [];
  let start = 0;
  let chunkIndex = 0;

  while (start < text.length) {
    let end = Math.min(start + safeChunkSize, text.length);

    if (end < text.length) {
      const slice = text.slice(start, end);
      const lastParagraph = slice.lastIndexOf('\n\n');
      const lastSentence = Math.max(
        slice.lastIndexOf('. '),
        slice.lastIndexOf('? '),
        slice.lastIndexOf('! '),
      );
      const lastSpace = slice.lastIndexOf(' ');

      const minBreak = Math.floor(safeChunkSize * 0.6);
      if (lastParagraph >= minBreak) {
        end = start + lastParagraph + 2;
      } else if (lastSentence >= minBreak) {
        end = start + lastSentence + 2;
      } else if (lastSpace >= minBreak) {
        end = start + lastSpace + 1;
      }
    }

    const piece = text.slice(start, end).trim();
    if (piece.length > 0) {
      chunks.push({ page, chunkIndex, content: piece });
      chunkIndex += 1;
    }

    if (end >= text.length) break;
    const nextStart = Math.max(end - safeOverlap, start + 1);
    start = nextStart;
  }

  return chunks;
}

export function buildUploadBatches(
  pages: readonly PageExtractionInput[],
  maxBatchBytes = MAX_UPLOAD_BATCH_BYTES,
  maxChunksPerBatch = MAX_CHUNKS_PER_BATCH,
): ChunkUploadBatch[] {
  const batches: ChunkUploadBatch[] = [];
  let currentChunks: TextChunkInput[] = [];
  let currentPageTexts: Record<string, string> = {};
  let currentBytes = 64;

  const flush = () => {
    if (currentChunks.length === 0 && Object.keys(currentPageTexts).length === 0) {
      return;
    }
    batches.push({
      chunks: currentChunks,
      pageTexts: currentPageTexts,
      approxBytes: currentBytes,
    });
    currentChunks = [];
    currentPageTexts = {};
    currentBytes = 64;
  };

  for (const entry of pages) {
    const cleanText = normalizeExtractedText(entry.text);
    const pageKey = String(entry.page);
    const pageChunks = isScannedPageText(cleanText)
      ? []
      : chunkPageText(entry.page, cleanText);

    const pageTextBytes = pageKey.length + cleanText.length * 2 + 16;

    if (
      pageChunks.length === 0 &&
      cleanText.length > 0 &&
      currentBytes + pageTextBytes > maxBatchBytes
    ) {
      flush();
    }

    if (cleanText.length > 0 && pageChunks.length === 0) {
      currentPageTexts[pageKey] = cleanText;
      currentBytes += pageTextBytes;
      continue;
    }

    let attachedPageText = false;
    for (const chunk of pageChunks) {
      const chunkBytes = chunk.content.length * 2 + 80;
      const extraPageTextBytes = !attachedPageText ? pageTextBytes : 0;

      const exceedsSize =
        currentChunks.length > 0 &&
        currentBytes + chunkBytes + extraPageTextBytes > maxBatchBytes;
      const exceedsCount = currentChunks.length >= maxChunksPerBatch;

      if (exceedsSize || exceedsCount) {
        flush();
      }

      if (!attachedPageText && cleanText.length > 0) {
        currentPageTexts[pageKey] = cleanText;
        currentBytes += pageTextBytes;
        attachedPageText = true;
      }

      currentChunks.push(chunk);
      currentBytes += chunkBytes;
    }
  }

  flush();
  return batches;
}

export function batchPageNumbersForOcr(
  scannedPages: readonly number[],
  maxPagesPerBatch = MAX_OCR_PAGES_PER_BATCH,
): number[][] {
  const uniqueSorted = Array.from(
    new Set(scannedPages.filter((p) => Number.isInteger(p) && p >= 1)),
  ).sort((a, b) => a - b);

  const safeSize = Math.max(1, maxPagesPerBatch);
  const result: number[][] = [];
  for (let i = 0; i < uniqueSorted.length; i += safeSize) {
    result.push(uniqueSorted.slice(i, i + safeSize));
  }
  return result;
}

export interface UploadChunkBudgetCheck {
  ok: boolean;
  needed: number;
  remaining: number | null;
}

export function countChunksInBatches(batches: readonly ChunkUploadBatch[]): number {
  let total = 0;
  for (const batch of batches) {
    total += batch.chunks.length;
  }
  return total;
}

/**
 * Pure pre-check before creating a document record on the server.
 * Compares the PDF's total chunk count against the user's remaining daily embed_chunk credits.
 */
export function checkUploadChunkBudget(
  neededChunks: number,
  remainingCredits: number | null | undefined,
): UploadChunkBudgetCheck {
  const needed = Math.max(0, Math.floor(Number.isFinite(neededChunks) ? neededChunks : 0));
  if (typeof remainingCredits !== 'number' || !Number.isFinite(remainingCredits)) {
    return { ok: true, needed, remaining: null };
  }
  const remaining = Math.max(0, Math.floor(remainingCredits));
  return {
    ok: needed <= remaining,
    needed,
    remaining,
  };
}
