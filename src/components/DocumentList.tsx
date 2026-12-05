import { memo, useRef, useState } from 'react';
import { AlertTriangle, FileText, Loader2, ScanText, Trash2 } from 'lucide-react';
import type { OcrProgressState } from '../hooks/useDocumentIngestion';
import type { StudyDocument } from '../types/domain';

interface DocumentListProps {
  documents: StudyDocument[];
  loading: boolean;
  ocrProgress: OcrProgressState | null;
  hasLocalFile: (documentId: string) => boolean;
  onRunOcr: (doc: StudyDocument, file?: File) => void;
  onDeleteDocument: (doc: StudyDocument) => void;
}

function formatScannedSummary(pages: readonly number[]): string {
  if (pages.length === 0) return '';
  if (pages.length <= 6) {
    return pages.join(', ');
  }
  return `${pages.slice(0, 6).join(', ')} +${pages.length - 6} more`;
}

export const DocumentList = memo(function DocumentList({
  documents,
  loading,
  ocrProgress,
  hasLocalFile,
  onRunOcr,
  onDeleteDocument,
}: DocumentListProps) {
  const reselectInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingOcrDoc, setPendingOcrDoc] = useState<StudyDocument | null>(null);

  if (loading) {
    return (
      <div className="space-y-2.5" aria-busy="true">
        <div className="h-16 animate-pulse rounded-xl border border-slate-200 bg-slate-50" />
        <div className="h-16 animate-pulse rounded-xl border border-slate-200 bg-slate-50" />
      </div>
    );
  }

  if (documents.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-6 text-center">
        <p className="text-sm font-medium text-slate-900">
          No PDFs uploaded in this course yet
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Upload your slides, notes, or past papers above. Answers and quizzes will only
          reference documents indexed here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <input
        ref={reselectInputRef}
        type="file"
        accept="application/pdf,.pdf"
        aria-label="Re-select original PDF for Vision OCR"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked && pendingOcrDoc) {
            onRunOcr(pendingOcrDoc, picked);
          }
          setPendingOcrDoc(null);
          e.target.value = '';
        }}
        className="sr-only"
      />

      <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        {documents.map((doc) => {
          const isRunningOcr = ocrProgress?.documentId === doc.id;
          const hasScanned = doc.scannedPages.length > 0;
          const localAvailable = hasLocalFile(doc.id);

          return (
            <li key={doc.id} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                    <FileText className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-900">
                      {doc.title}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span className="font-mono tabular-nums">
                        {doc.pageCount} {doc.pageCount === 1 ? 'page' : 'pages'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          doc.status === 'ready'
                            ? 'font-medium text-emerald-700'
                            : doc.status === 'needs_ocr'
                              ? 'font-medium text-amber-700'
                              : doc.status === 'error'
                                ? 'font-medium text-red-700'
                                : 'text-slate-600'
                        }
                      >
                        {doc.status === 'ready'
                          ? 'Indexed'
                          : doc.status === 'needs_ocr'
                            ? 'Scanned PDF (needs OCR)'
                            : doc.status === 'error'
                              ? 'Error'
                              : 'Indexing...'}
                      </span>
                    </div>

                    {doc.errorMessage && (
                      <p className="mt-1.5 text-xs text-red-700">{doc.errorMessage}</p>
                    )}

                    {hasScanned && (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-950">
                        <div className="flex items-start gap-2">
                          <AlertTriangle
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600"
                            aria-hidden="true"
                          />
                          <span>
                            {doc.scannedPages.length} scanned or empty{' '}
                            {doc.scannedPages.length === 1 ? 'page' : 'pages'} detected
                            (p.{' '}
                            <span className="font-mono tabular-nums">
                              {formatScannedSummary(doc.scannedPages)}
                            </span>
                            ).
                          </span>
                        </div>

                        <button
                          type="button"
                          disabled={ocrProgress !== null}
                          onClick={() => {
                            if (localAvailable) {
                              onRunOcr(doc);
                            } else {
                              setPendingOcrDoc(doc);
                              reselectInputRef.current?.click();
                            }
                          }}
                          className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100/70 disabled:opacity-50"
                        >
                          {isRunningOcr ? (
                            <>
                              <Loader2
                                className="h-3.5 w-3.5 animate-spin"
                                aria-hidden="true"
                              />
                              Running OCR...
                            </>
                          ) : (
                            <>
                              <ScanText className="h-3.5 w-3.5" aria-hidden="true" />
                              {localAvailable
                                ? `Run Vision OCR (${doc.scannedPages.length}p)`
                                : `Select PDF & Run OCR`}
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    {isRunningOcr && ocrProgress && (
                      <p className="mt-2 text-xs text-slate-600">
                        {ocrProgress.detail}{' '}
                        <span className="font-mono tabular-nums">
                          ({ocrProgress.completedPages}/{ocrProgress.totalPages})
                        </span>
                      </p>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  aria-label={`Delete document ${doc.title}`}
                  disabled={isRunningOcr}
                  onClick={() => onDeleteDocument(doc)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
});
