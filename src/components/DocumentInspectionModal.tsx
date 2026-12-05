import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';
import { apiFetch, ClientApiError } from '../lib/apiClient';
import type { Citation, DocumentPageSnapshot } from '../types/domain';

interface DocumentInspectionModalProps {
  citation: Citation | null;
  onClose: () => void;
}

const snapshotCache = new Map<string, DocumentPageSnapshot>();

function splitWithHighlight(text: string, quote: string): Array<{ text: string; hit: boolean }> {
  const cleanQuote = quote.trim();
  if (!cleanQuote || cleanQuote.length < 4) {
    return [{ text, hit: false }];
  }

  const lowerText = text.toLowerCase();
  const candidates = [
    cleanQuote,
    cleanQuote.slice(0, 80),
    cleanQuote.slice(0, 40),
  ].filter((c) => c.length >= 8);

  for (const needle of candidates) {
    const idx = lowerText.indexOf(needle.toLowerCase());
    if (idx !== -1) {
      return [
        { text: text.slice(0, idx), hit: false },
        { text: text.slice(idx, idx + needle.length), hit: true },
        { text: text.slice(idx + needle.length), hit: false },
      ].filter((seg) => seg.text.length > 0);
    }
  }

  return [{ text, hit: false }];
}

export function DocumentInspectionModal({
  citation,
  onClose,
}: DocumentInspectionModalProps) {
  const [snapshot, setSnapshot] = useState<DocumentPageSnapshot | null>(null);
  const [page, setPage] = useState<number>(citation?.page ?? 1);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const loadSnapshot = async (documentId: string, targetPage: number) => {
    const cached = snapshotCache.get(documentId);
    if (cached && cached.pageTexts[String(targetPage)]) {
      setSnapshot(cached);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ document: DocumentPageSnapshot }>(
        `/api/documents/${documentId}`,
      );
      snapshotCache.set(documentId, res.document);
      setSnapshot(res.document);
    } catch (err: unknown) {
      setError(
        err instanceof ClientApiError
          ? err.message
          : 'Could not load document page snapshot.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!citation) return;
    setPage(citation.page);
    void loadSnapshot(citation.documentId, citation.page);
  }, [citation]);

  useEffect(() => {
    if (!citation) return;
    closeButtonRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [citation, onClose]);

  const pageText = useMemo(() => {
    if (!snapshot) return '';
    return snapshot.pageTexts[String(page)] ?? '';
  }, [snapshot, page]);

  const highlightedSegments = useMemo(() => {
    if (!citation || page !== citation.page) {
      return [{ text: pageText, hit: false }];
    }
    return splitWithHighlight(pageText, citation.quote);
  }, [pageText, citation, page]);

  if (!citation) return null;

  const totalPages = snapshot?.pageCount ?? Math.max(citation.page, 1);
  const isScannedPage = snapshot?.scannedPages.includes(page) ?? false;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="doc-inspect-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-[1px] sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="doc-inspect-title"
                className="truncate text-base font-semibold text-slate-900"
              >
                {snapshot?.title ?? citation.documentTitle}
              </h2>
              <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                Page {page} of {totalPages}
                {page === citation.page ? ' · Cited page' : ''}
              </p>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close document inspector"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Cited quote reference */}
        {citation.quote.trim().length > 0 && (
          <div className="border-b border-slate-100 bg-emerald-50/50 px-5 py-3 text-xs text-emerald-950">
            <span className="font-medium text-emerald-800">Cited excerpt (p. {citation.page}): </span>
            <span>“{citation.quote}”</span>
          </div>
        )}

        {/* Page content */}
        <div className="min-h-[260px] flex-1 overflow-y-auto px-5 py-5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-600" aria-hidden="true" />
              Loading page {page}...
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
              <AlertCircle className="h-6 w-6 text-red-600" aria-hidden="true" />
              <p className="text-sm text-red-700">{error}</p>
              <button
                type="button"
                onClick={() => void loadSnapshot(citation.documentId, page)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </button>
            </div>
          ) : pageText.length === 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 text-xs text-amber-950">
              {isScannedPage
                ? `Page ${page} is flagged as a scanned page with no OCR text stored yet.`
                : `No extracted text snapshot was stored for page ${page}.`}
            </div>
          ) : (
            <article className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
              {highlightedSegments.map((seg, idx) =>
                seg.hit ? (
                  <mark
                    key={idx}
                    className="rounded bg-emerald-100 px-1 py-0.5 text-emerald-950"
                  >
                    {seg.text}
                  </mark>
                ) : (
                  <span key={idx}>{seg.text}</span>
                ),
              )}
            </article>
          )}
        </div>

        {/* Footer pager */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {page !== citation.page && (
            <button
              type="button"
              onClick={() => setPage(citation.page)}
              className="min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-50"
            >
              Jump back to cited page {citation.page}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
