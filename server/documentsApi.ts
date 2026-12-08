import type {
  DocumentPageSnapshot,
  DocumentStatus,
  StudyDocument,
  UsageSummary,
} from '../src/types/domain.ts';
import {
  chunkPageText,
  normalizeExtractedText,
  type TextChunkInput,
} from '../src/lib/chunking.ts';
import { createRequestDeadline } from './deadline.ts';
import { embedTexts } from './embeddings.ts';
import { ApiHttpError, jsonResponse, type ApiRequest, type ApiResponse } from './http.ts';
import type { ApiLogContext } from './logger.ts';
import {
  ocrScannedPages,
  validateOcrInputs,
  type OcrPageImageInput,
} from './ocr.ts';
import { consumeOrThrow, refund } from './quota.ts';
import type { AuthenticatedContext } from './supabase.ts';

interface DocumentDbRow {
  id: string;
  user_id: string;
  course_id: string;
  title: string;
  file_name: string;
  page_count: number;
  scanned_pages: number[] | null;
  page_texts?: Record<string, string> | null;
  status: DocumentStatus;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

const MAX_CHUNKS_PER_REQUEST = 32;
const MAX_CHUNK_CHARS = 4000;

function mapDocumentRow(row: DocumentDbRow): StudyDocument {
  return {
    id: row.id,
    userId: row.user_id,
    courseId: row.course_id,
    title: row.title,
    fileName: row.file_name,
    pageCount: row.page_count,
    scannedPages: Array.isArray(row.scanned_pages) ? row.scanned_pages : [],
    status: row.status,
    errorMessage: row.error_message ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function mergePageTexts(
  auth: AuthenticatedContext,
  documentId: string,
  pageTexts: Record<string, string>,
): Promise<void> {
  if (Object.keys(pageTexts).length === 0) return;

  const { error: rpcError } = await auth.userClient.rpc('merge_document_page_texts', {
    p_document_id: documentId,
    p_user_id: auth.userId,
    p_page_texts: pageTexts,
  });

  if (!rpcError) return;

  // Fallback if migration 002 RPC hasn't been applied yet: read-modify-write under RLS.
  const { data: existing, error: readErr } = await auth.userClient
    .from('documents')
    .select('page_texts')
    .eq('id', documentId)
    .eq('user_id', auth.userId)
    .single();

  if (readErr) {
    throw new ApiHttpError(
      500,
      'INTERNAL_ERROR',
      `Failed to update document page snapshots: ${readErr.message}`,
      true,
    );
  }

  const merged = {
    ...((existing?.page_texts as Record<string, string> | null) ?? {}),
    ...pageTexts,
  };

  const { error: updateErr } = await auth.userClient
    .from('documents')
    .update({ page_texts: merged, updated_at: new Date().toISOString() })
    .eq('id', documentId)
    .eq('user_id', auth.userId);

  if (updateErr) {
    throw new ApiHttpError(
      500,
      'INTERNAL_ERROR',
      `Failed to save document page text: ${updateErr.message}`,
      true,
    );
  }
}

export async function handleDocumentRoutes(
  method: string,
  path: string,
  req: ApiRequest,
  auth: AuthenticatedContext,
  logCtx?: ApiLogContext,
): Promise<ApiResponse | null> {
  // GET /api/courses/:courseId/documents
  const courseDocsMatch = path.match(/^\/courses\/([0-9a-fA-F-]{36})\/documents$/);
  if (courseDocsMatch) {
    const courseId = courseDocsMatch[1];

    if (method === 'GET') {
      const { data, error } = await auth.userClient
        .from('documents')
        .select(
          'id, user_id, course_id, title, file_name, page_count, scanned_pages, status, error_message, created_at, updated_at',
        )
        .eq('course_id', courseId)
        .eq('user_id', auth.userId)
        .order('created_at', { ascending: false });

      if (error) {
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          `Failed to load documents: ${error.message}`,
          true,
        );
      }

      return jsonResponse(200, {
        documents: (data ?? []).map((row) => mapDocumentRow(row as DocumentDbRow)),
      });
    }

    // POST /api/courses/:courseId/documents — initialize document metadata before chunk batches
    if (method === 'POST') {
      const body = (req.body ?? {}) as {
        title?: unknown;
        fileName?: unknown;
        pageCount?: unknown;
        scannedPages?: unknown;
      };

      const fileName =
        typeof body.fileName === 'string' ? body.fileName.trim() : '';
      const title =
        typeof body.title === 'string' && body.title.trim().length > 0
          ? body.title.trim()
          : fileName.replace(/\.pdf$/i, '');
      const pageCount =
        typeof body.pageCount === 'number' && Number.isInteger(body.pageCount)
          ? body.pageCount
          : -1;
      const scannedPages = Array.isArray(body.scannedPages)
        ? Array.from(
            new Set(
              body.scannedPages.filter(
                (p): p is number =>
                  typeof p === 'number' && Number.isInteger(p) && p >= 1 && p <= pageCount,
              ),
            ),
          ).sort((a, b) => a - b)
        : [];

      if (!fileName || fileName.length > 260) {
        throw new ApiHttpError(
          400,
          'BAD_REQUEST',
          'A valid PDF filename (1–260 characters) is required.',
          false,
        );
      }
      if (!title || title.length > 240) {
        throw new ApiHttpError(
          400,
          'BAD_REQUEST',
          'Document title must be between 1 and 240 characters.',
          false,
        );
      }
      if (pageCount < 1 || pageCount > 1000) {
        throw new ApiHttpError(
          400,
          'BAD_REQUEST',
          'Document pageCount must be an integer between 1 and 1000.',
          false,
        );
      }

      // Verify caller owns the target course
      const { data: courseRow, error: courseErr } = await auth.userClient
        .from('courses')
        .select('id')
        .eq('id', courseId)
        .eq('user_id', auth.userId)
        .maybeSingle();

      if (courseErr || !courseRow) {
        throw new ApiHttpError(
          404,
          'NOT_FOUND',
          'Course not found or you do not have access to it.',
          false,
        );
      }

      const { data, error } = await auth.userClient
        .from('documents')
        .insert({
          user_id: auth.userId,
          course_id: courseId,
          title,
          file_name: fileName,
          page_count: pageCount,
          scanned_pages: scannedPages,
          page_texts: {},
          status: 'indexing',
        })
        .select(
          'id, user_id, course_id, title, file_name, page_count, scanned_pages, status, error_message, created_at, updated_at',
        )
        .single();

      if (error || !data) {
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          `Failed to create document record: ${error?.message ?? 'Unknown error'}`,
          true,
        );
      }

      return jsonResponse(201, {
        document: mapDocumentRow(data as DocumentDbRow),
      });
    }
  }

  // POST /api/documents/:documentId/chunks — embed & store a sub-4MB chunk batch
  const chunksMatch = path.match(/^\/documents\/([0-9a-fA-F-]{36})\/chunks$/);
  if (chunksMatch && method === 'POST') {
    const deadline = createRequestDeadline();
    const documentId = chunksMatch[1];
    const body = (req.body ?? {}) as {
      chunks?: unknown;
      pageTexts?: unknown;
      finalize?: unknown;
    };

    const { data: docRow, error: docErr } = await auth.userClient
      .from('documents')
      .select(
        'id, user_id, course_id, title, file_name, page_count, scanned_pages, status, error_message, created_at, updated_at',
      )
      .eq('id', documentId)
      .eq('user_id', auth.userId)
      .maybeSingle();

    if (docErr || !docRow) {
      throw new ApiHttpError(
        404,
        'NOT_FOUND',
        'Document not found or you do not have access to it.',
        false,
      );
    }

    const doc = docRow as DocumentDbRow;

    const rawChunks = Array.isArray(body.chunks) ? body.chunks : [];
    if (rawChunks.length > MAX_CHUNKS_PER_REQUEST) {
      throw new ApiHttpError(
        400,
        'BAD_REQUEST',
        `At most ${MAX_CHUNKS_PER_REQUEST} chunks may be uploaded per batch.`,
        false,
      );
    }

    const validChunks: TextChunkInput[] = [];
    for (const item of rawChunks) {
      const rec = item as { page?: unknown; chunkIndex?: unknown; content?: unknown };
      if (
        typeof rec.page !== 'number' ||
        !Number.isInteger(rec.page) ||
        rec.page < 1 ||
        rec.page > doc.page_count
      ) {
        throw new ApiHttpError(400, 'BAD_REQUEST', 'Chunk has invalid page number.', false);
      }
      const clean =
        typeof rec.content === 'string' ? normalizeExtractedText(rec.content) : '';
      if (!clean || clean.length > MAX_CHUNK_CHARS) {
        throw new ApiHttpError(
          400,
          'BAD_REQUEST',
          `Chunk content must be 1–${MAX_CHUNK_CHARS} characters.`,
          false,
        );
      }
      const chunkIndex =
        typeof rec.chunkIndex === 'number' && Number.isInteger(rec.chunkIndex) && rec.chunkIndex >= 0
          ? rec.chunkIndex
          : 0;
      validChunks.push({ page: rec.page, chunkIndex, content: clean });
    }

    const sanitizedPageTexts: Record<string, string> = {};
    if (body.pageTexts && typeof body.pageTexts === 'object' && !Array.isArray(body.pageTexts)) {
      for (const [k, v] of Object.entries(body.pageTexts as Record<string, unknown>)) {
        const pageNum = Number(k);
        if (
          Number.isInteger(pageNum) &&
          pageNum >= 1 &&
          pageNum <= doc.page_count &&
          typeof v === 'string'
        ) {
          sanitizedPageTexts[String(pageNum)] = normalizeExtractedText(v).slice(0, 25_000);
        }
      }
    }

    let insertedCount = 0;
    let updatedUsage: UsageSummary | undefined;
    if (validChunks.length > 0) {
      if (logCtx) logCtx.kind = 'embed_chunk';
      let reservation;
      try {
        reservation = await consumeOrThrow(auth, 'embed_chunk', validChunks.length);
      } catch (err: unknown) {
        if (err instanceof ApiHttpError && err.code === 'DAILY_LIMIT_REACHED') {
          await auth.userClient
            .from('documents')
            .update({
              status: 'error',
              error_message:
                'Daily upload limit reached — delete and re-upload tomorrow, or upgrade to Pro.',
              updated_at: new Date().toISOString(),
            })
            .eq('id', doc.id)
            .eq('user_id', auth.userId);
        }
        throw err;
      }

      try {
        const vectors = await embedTexts(
          validChunks.map((c) => c.content),
          deadline,
          logCtx,
        );
        const rows = validChunks.map((chunk, idx) => ({
          user_id: auth.userId,
          course_id: doc.course_id,
          document_id: doc.id,
          page: chunk.page,
          chunk_index: chunk.chunkIndex,
          content: chunk.content,
          embedding: vectors[idx],
        }));

        const { error: insertErr } = await auth.userClient.from('chunks').insert(rows);
        if (insertErr) {
          throw new ApiHttpError(
            500,
            'INTERNAL_ERROR',
            `Failed to save chunk embeddings: ${insertErr.message}`,
            true,
          );
        }
        insertedCount = rows.length;
        updatedUsage = reservation.summary;
      } catch (err: unknown) {
        await refund(auth, 'embed_chunk', validChunks.length, reservation.day);
        throw err;
      }
    }

    await mergePageTexts(auth, doc.id, sanitizedPageTexts);

    let updatedDoc = mapDocumentRow(doc);
    if (body.finalize === true) {
      const { count: totalChunks, error: countErr } = await auth.userClient
        .from('chunks')
        .select('id', { count: 'exact', head: true })
        .eq('document_id', doc.id)
        .eq('user_id', auth.userId);

      if (countErr) {
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          `Failed to verify indexed chunks: ${countErr.message}`,
          true,
        );
      }

      const scannedList = Array.isArray(doc.scanned_pages) ? doc.scanned_pages : [];
      const nextStatus: DocumentStatus =
        (totalChunks ?? 0) === 0 && scannedList.length > 0
          ? 'needs_ocr'
          : (totalChunks ?? 0) === 0
            ? 'error'
            : 'ready';
      const nextError =
        nextStatus === 'error'
          ? 'No readable text was extracted from this PDF.'
          : null;

      const { data: finalRow, error: finalErr } = await auth.userClient
        .from('documents')
        .update({
          status: nextStatus,
          error_message: nextError,
          updated_at: new Date().toISOString(),
        })
        .eq('id', doc.id)
        .eq('user_id', auth.userId)
        .select(
          'id, user_id, course_id, title, file_name, page_count, scanned_pages, status, error_message, created_at, updated_at',
        )
        .single();

      if (finalErr || !finalRow) {
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          `Failed to finalize document: ${finalErr?.message ?? 'Unknown error'}`,
          true,
        );
      }
      updatedDoc = mapDocumentRow(finalRow as DocumentDbRow);
    }

    return jsonResponse(200, {
      insertedChunks: insertedCount,
      document: updatedDoc,
      ...(updatedUsage ? { usage: updatedUsage } : {}),
    });
  }

  // POST /api/documents/:documentId/ocr — run Gemini Vision OCR on a small batch of scanned pages
  const ocrMatch = path.match(/^\/documents\/([0-9a-fA-F-]{36})\/ocr$/);
  if (ocrMatch && method === 'POST') {
    const deadline = createRequestDeadline();
    const documentId = ocrMatch[1];
    const body = (req.body ?? {}) as { pages?: unknown };

    const { data: docRow, error: docErr } = await auth.userClient
      .from('documents')
      .select(
        'id, user_id, course_id, title, file_name, page_count, scanned_pages, status, error_message, created_at, updated_at',
      )
      .eq('id', documentId)
      .eq('user_id', auth.userId)
      .maybeSingle();

    if (docErr || !docRow) {
      throw new ApiHttpError(
        404,
        'NOT_FOUND',
        'Document not found or you do not have access to it.',
        false,
      );
    }
    const doc = docRow as DocumentDbRow;

    const rawPages = Array.isArray(body.pages) ? body.pages : [];
    const ocrInputs: OcrPageImageInput[] = rawPages.map((entry) => {
      const rec = entry as { page?: unknown; mimeType?: unknown; base64?: unknown };
      return {
        page: typeof rec.page === 'number' ? rec.page : -1,
        mimeType: (typeof rec.mimeType === 'string'
          ? rec.mimeType
          : 'image/jpeg') as OcrPageImageInput['mimeType'],
        base64: typeof rec.base64 === 'string' ? rec.base64 : '',
      };
    });

    if (ocrInputs.length === 0) {
      throw new ApiHttpError(400, 'BAD_REQUEST', 'Provide at least one scanned page image.', false);
    }
    for (const item of ocrInputs) {
      if (item.page < 1 || item.page > doc.page_count) {
        throw new ApiHttpError(
          400,
          'BAD_REQUEST',
          `Page ${item.page} is out of range for this document.`,
          false,
        );
      }
    }
    validateOcrInputs(ocrInputs);

    if (logCtx) logCtx.kind = 'ocr_page';
    const reservation = await consumeOrThrow(auth, 'ocr_page', ocrInputs.length);

    try {
      const ocrResults = await ocrScannedPages(ocrInputs, deadline, logCtx);

      const newChunks: TextChunkInput[] = [];
      const pageTexts: Record<string, string> = {};
      const processedPages = new Set<number>();

      for (const res of ocrResults) {
        processedPages.add(res.page);
        if (res.text.length > 0) {
          pageTexts[String(res.page)] = res.text;
          newChunks.push(...chunkPageText(res.page, res.text));
        }
      }

      // Remove any existing chunks on these specific pages before inserting OCR chunks (idempotent retry)
      const processedPageList = Array.from(processedPages);
      await auth.userClient
        .from('chunks')
        .delete()
        .eq('document_id', doc.id)
        .eq('user_id', auth.userId)
        .in('page', processedPageList);

      if (newChunks.length > 0) {
        const vectors = await embedTexts(
          newChunks.map((c) => c.content),
          deadline,
        );
        const rows = newChunks.map((chunk, idx) => ({
          user_id: auth.userId,
          course_id: doc.course_id,
          document_id: doc.id,
          page: chunk.page,
          chunk_index: chunk.chunkIndex,
          content: chunk.content,
          embedding: vectors[idx],
        }));

        const { error: insertErr } = await auth.userClient.from('chunks').insert(rows);
        if (insertErr) {
          throw new ApiHttpError(
            500,
            'INTERNAL_ERROR',
            `Failed to store OCR chunk embeddings: ${insertErr.message}`,
            true,
          );
        }
      }

      await mergePageTexts(auth, doc.id, pageTexts);

      const remainingScanned = (doc.scanned_pages ?? []).filter(
        (p) => !processedPages.has(p),
      );

      const { count: totalChunks } = await auth.userClient
        .from('chunks')
        .select('id', { count: 'exact', head: true })
        .eq('document_id', doc.id)
        .eq('user_id', auth.userId);

      const nextStatus: DocumentStatus =
        (totalChunks ?? 0) > 0
          ? 'ready'
          : remainingScanned.length > 0
            ? 'needs_ocr'
            : 'error';

      const { data: updatedRow, error: updateErr } = await auth.userClient
        .from('documents')
        .update({
          scanned_pages: remainingScanned,
          status: nextStatus,
          error_message:
            nextStatus === 'error'
              ? 'OCR found no readable text on the scanned pages.'
              : null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', doc.id)
        .eq('user_id', auth.userId)
        .select(
          'id, user_id, course_id, title, file_name, page_count, scanned_pages, status, error_message, created_at, updated_at',
        )
        .single();

      if (updateErr || !updatedRow) {
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          `Failed to update document after OCR: ${updateErr?.message ?? 'Unknown error'}`,
          true,
        );
      }

      return jsonResponse(200, {
        processedPages: processedPageList,
        insertedChunks: newChunks.length,
        document: mapDocumentRow(updatedRow as DocumentDbRow),
        usage: reservation.summary,
      });
    } catch (err: unknown) {
      await refund(auth, 'ocr_page', ocrInputs.length, reservation.day);
      throw err;
    }
  }

  // GET or DELETE /api/documents/:documentId
  const singleDocMatch = path.match(/^\/documents\/([0-9a-fA-F-]{36})$/);
  if (singleDocMatch) {
    const documentId = singleDocMatch[1];

    if (method === 'GET') {
      const { data, error } = await auth.userClient
        .from('documents')
        .select('id, title, file_name, page_count, scanned_pages, page_texts')
        .eq('id', documentId)
        .eq('user_id', auth.userId)
        .maybeSingle();

      if (error || !data) {
        throw new ApiHttpError(
          404,
          'NOT_FOUND',
          'Document not found or you do not have access to it.',
          false,
        );
      }

      const snapshot: DocumentPageSnapshot = {
        documentId: data.id as string,
        title: data.title as string,
        fileName: data.file_name as string,
        pageCount: data.page_count as number,
        scannedPages: Array.isArray(data.scanned_pages) ? data.scanned_pages : [],
        pageTexts: (data.page_texts as Record<string, string> | null) ?? {},
      };
      return jsonResponse(200, { document: snapshot });
    }

    if (method === 'DELETE') {
      const { error } = await auth.userClient
        .from('documents')
        .delete()
        .eq('id', documentId)
        .eq('user_id', auth.userId);

      if (error) {
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          `Failed to delete document: ${error.message}`,
          true,
        );
      }
      return jsonResponse(200, { deleted: true, id: documentId });
    }
  }

  return null;
}
