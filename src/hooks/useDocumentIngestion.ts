import { useCallback, useRef, useState } from 'react';
import { apiFetch, ClientApiError } from '../lib/apiClient';
import {
  batchPageNumbersForOcr,
  buildUploadBatches,
  checkUploadChunkBudget,
  countChunksInBatches,
} from '../lib/chunking';
import { extractPdfInBrowser, renderPdfPagesToImages } from '../lib/pdfExtractor';
import type { StudyDocument, UsageSummary } from '../types/domain';

export type UploadTaskPhase =
  | 'extracting'
  | 'uploading'
  | 'ocr'
  | 'done'
  | 'needs_ocr'
  | 'error';

export interface UploadTaskItem {
  localId: string;
  fileName: string;
  phase: UploadTaskPhase;
  detail: string;
  percent: number;
  scannedPages: number[];
  documentId?: string;
  error?: string;
  limitReached?: boolean;
}

export interface OcrProgressState {
  documentId: string;
  completedPages: number;
  totalPages: number;
  detail: string;
}

interface UseDocumentIngestionOptions {
  courseId: string | null;
  usage: UsageSummary | null;
  onUsageChange: (usage: UsageSummary) => void;
  onDocumentMutated: (doc: StudyDocument) => void;
  onErrorToast: (title: string, description: string, onRetry?: () => void) => void;
  onWarningToast: (title: string, description: string) => void;
  onInfoToast: (title: string, description: string) => void;
}

export function useDocumentIngestion({
  courseId,
  usage,
  onUsageChange,
  onDocumentMutated,
  onErrorToast,
  onWarningToast,
  onInfoToast,
}: UseDocumentIngestionOptions) {
  const [tasks, setTasks] = useState<UploadTaskItem[]>([]);
  const [ocrProgress, setOcrProgress] = useState<OcrProgressState | null>(null);
  const [ocrLimitError, setOcrLimitError] = useState<string | null>(null);
  const localFilesRef = useRef<Map<string, File>>(new Map());

  const updateTask = useCallback(
    (localId: string, patch: Partial<UploadTaskItem>) => {
      setTasks((prev) =>
        prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const hasLocalFile = useCallback((documentId: string): boolean => {
    return localFilesRef.current.has(documentId);
  }, []);

  const uploadFiles = useCallback(
    async (files: FileList | File[]) => {
      if (!courseId) {
        onErrorToast(
          'Select a course first',
          'Create or choose a course before uploading PDF files.',
        );
        return;
      }

      const list = Array.from(files);
      if (list.length === 0) return;

      const initialTasks: UploadTaskItem[] = list.map((file) => ({
        localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        fileName: file.name,
        phase: 'extracting',
        detail: 'Waiting to extract text...',
        percent: 5,
        scannedPages: [],
      }));

      setTasks((prev) => [...initialTasks, ...prev].slice(0, 12));

      let runningRemaining: number | null =
        usage?.byKind?.embed_chunk?.remaining ?? null;

      for (let i = 0; i < list.length; i += 1) {
        const file = list[i];
        const task = initialTasks[i];
        if (!file || !task) continue;

        try {
          updateTask(task.localId, {
            phase: 'extracting',
            detail: 'Reading PDF pages in browser...',
            percent: 10,
          });

          const extracted = await extractPdfInBrowser(file, ({ currentPage, totalPages }) => {
            const pct = 10 + Math.round((currentPage / Math.max(totalPages, 1)) * 35);
            updateTask(task.localId, {
              detail: `Extracting page ${currentPage} of ${totalPages}...`,
              percent: pct,
            });
          });

          const batches = buildUploadBatches(extracted.pages);
          const neededChunks = countChunksInBatches(batches);
          const budget = checkUploadChunkBudget(neededChunks, runningRemaining);

          if (!budget.ok) {
            const limitMessage = `This PDF needs ${budget.needed} upload credits, you have ${budget.remaining} left today.`;
            updateTask(task.localId, {
              phase: 'error',
              detail: 'Daily upload limit reached',
              error: limitMessage,
              limitReached: true,
              percent: 100,
            });
            onWarningToast('Daily upload limit reached', limitMessage);
            continue;
          }

          updateTask(task.localId, {
            phase: 'uploading',
            detail: 'Creating document record...',
            percent: 48,
            scannedPages: extracted.scannedPages,
          });

          const created = await apiFetch<{ document: StudyDocument }>(
            `/api/courses/${courseId}/documents`,
            {
              method: 'POST',
              body: {
                title: extracted.title,
                fileName: extracted.fileName,
                pageCount: extracted.pageCount,
                scannedPages: extracted.scannedPages,
              },
            },
          );

          const docId = created.document.id;
          localFilesRef.current.set(docId, file);
          onDocumentMutated(created.document);

          let latestDoc = created.document;

          if (batches.length === 0) {
            // Purely scanned/empty PDF: finalize immediately so it surfaces needs_ocr cleanly.
            const res = await apiFetch<{
              document: StudyDocument;
              usage?: UsageSummary;
            }>(`/api/documents/${docId}/chunks`, {
              method: 'POST',
              body: { chunks: [], pageTexts: {}, finalize: true },
            });
            latestDoc = res.document;
            if (res.usage) {
              onUsageChange(res.usage);
              runningRemaining = res.usage.byKind.embed_chunk.remaining;
            }
          } else {
            for (let b = 0; b < batches.length; b += 1) {
              const batch = batches[b];
              if (!batch) continue;
              const isLast = b === batches.length - 1;
              updateTask(task.localId, {
                documentId: docId,
                phase: 'uploading',
                detail: `Indexing batch ${b + 1} of ${batches.length} (${batch.chunks.length} chunks)...`,
                percent: 50 + Math.round(((b + 1) / batches.length) * 48),
              });

              const res = await apiFetch<{
                document: StudyDocument;
                usage?: UsageSummary;
              }>(`/api/documents/${docId}/chunks`, {
                method: 'POST',
                body: {
                  chunks: batch.chunks,
                  pageTexts: batch.pageTexts,
                  finalize: isLast,
                },
              });
              latestDoc = res.document;
              if (res.usage) {
                onUsageChange(res.usage);
                runningRemaining = res.usage.byKind.embed_chunk.remaining;
              }
            }
          }

          onDocumentMutated(latestDoc);

          if (latestDoc.status === 'needs_ocr') {
            updateTask(task.localId, {
              documentId: docId,
              phase: 'needs_ocr',
              detail: `All ${extracted.scannedPages.length} pages appear scanned (no text layer). Run Vision OCR below.`,
              percent: 100,
              scannedPages: extracted.scannedPages,
            });
          } else if (extracted.scannedPages.length > 0) {
            updateTask(task.localId, {
              documentId: docId,
              phase: 'done',
              detail: `Indexed ${extracted.pageCount - extracted.scannedPages.length} text pages · ${extracted.scannedPages.length} scanned page(s) flagged for optional OCR.`,
              percent: 100,
              scannedPages: extracted.scannedPages,
            });
          } else {
            updateTask(task.localId, {
              documentId: docId,
              phase: 'done',
              detail: `Indexed all ${extracted.pageCount} pages.`,
              percent: 100,
            });
          }
        } catch (err: unknown) {
          const isLimitReached =
            err instanceof ClientApiError && err.code === 'DAILY_LIMIT_REACHED';
          const message =
            err instanceof ClientApiError || err instanceof Error
              ? err.message
              : 'Failed to ingest PDF.';
          updateTask(task.localId, {
            phase: 'error',
            detail: isLimitReached ? 'Daily upload limit reached' : 'Upload failed',
            error: message,
            limitReached: isLimitReached,
            percent: 100,
          });
          if (isLimitReached) {
            runningRemaining = 0;
            onWarningToast('Daily upload limit reached', message);
          } else {
            onErrorToast(`Failed to ingest ${file.name}`, message, () => {
              void uploadFiles([file]);
            });
          }
        }
      }
    },
    [
      courseId,
      usage,
      onUsageChange,
      onDocumentMutated,
      onErrorToast,
      onWarningToast,
      updateTask,
    ],
  );

  const runOcrForDocument = useCallback(
    async (doc: StudyDocument, overrideFile?: File) => {
      const file = overrideFile ?? localFilesRef.current.get(doc.id);
      if (!file) {
        onErrorToast(
          'Re-select PDF for OCR',
          'Because PDFs are parsed locally in your browser, please select the original PDF file to render its scanned pages for OCR.',
        );
        return;
      }

      localFilesRef.current.set(doc.id, file);
      const batches = batchPageNumbersForOcr(doc.scannedPages);
      if (batches.length === 0) return;

      const totalPages = doc.scannedPages.length;
      let completedPages = 0;

      setOcrLimitError(null);
      setOcrProgress({
        documentId: doc.id,
        completedPages: 0,
        totalPages,
        detail: `Preparing ${totalPages} scanned page(s) for Vision OCR...`,
      });

      try {
        let latestDoc = doc;
        for (let i = 0; i < batches.length; i += 1) {
          const pageBatch = batches[i];
          if (!pageBatch || pageBatch.length === 0) continue;

          setOcrProgress({
            documentId: doc.id,
            completedPages,
            totalPages,
            detail: `Rendering & reading scanned pages ${pageBatch.join(', ')} (batch ${i + 1}/${batches.length})...`,
          });

          const renderedImages = await renderPdfPagesToImages(file, pageBatch);
          const res = await apiFetch<{
            processedPages: number[];
            insertedChunks: number;
            document: StudyDocument;
            usage?: UsageSummary;
          }>(`/api/documents/${doc.id}/ocr`, {
            method: 'POST',
            body: { pages: renderedImages },
          });

          if (res.usage) {
            onUsageChange(res.usage);
          }

          completedPages += pageBatch.length;
          latestDoc = res.document;
          onDocumentMutated(latestDoc);
        }

        onInfoToast(
          'Scanned-page OCR complete',
          `Processed ${completedPages} scanned page(s) for ${latestDoc.title}.`,
        );
      } catch (err: unknown) {
        const isLimitReached =
          err instanceof ClientApiError && err.code === 'DAILY_LIMIT_REACHED';
        const message =
          err instanceof ClientApiError || err instanceof Error
            ? err.message
            : 'OCR request failed.';
        if (isLimitReached) {
          setOcrLimitError(message);
          onWarningToast('Daily OCR limit reached', message);
        } else {
          onErrorToast(`OCR failed for ${doc.title}`, message, () => {
            void runOcrForDocument(doc, file);
          });
        }
      } finally {
        setOcrProgress(null);
      }
    },
    [onDocumentMutated, onUsageChange, onErrorToast, onWarningToast, onInfoToast],
  );

  const dismissTask = useCallback((localId: string) => {
    setTasks((prev) => prev.filter((item) => item.localId !== localId));
  }, []);

  const clearOcrLimitError = useCallback(() => {
    setOcrLimitError(null);
  }, []);

  return {
    tasks,
    ocrProgress,
    ocrLimitError,
    clearOcrLimitError,
    hasLocalFile,
    uploadFiles,
    runOcrForDocument,
    dismissTask,
  };
}
