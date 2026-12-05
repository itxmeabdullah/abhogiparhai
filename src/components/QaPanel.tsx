import { memo, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  FileSearch,
  Loader2,
  RotateCcw,
  Send,
} from 'lucide-react';
import { apiFetch, ClientApiError } from '../lib/apiClient';
import type {
  Citation,
  GroundedAnswer,
  StudyDocument,
  UsageSummary,
} from '../types/domain';
import { useToast } from './ToastProvider';

interface QaTurn {
  id: string;
  question: string;
  status: 'loading' | 'done' | 'error';
  result?: GroundedAnswer;
  error?: string;
  limitReached?: boolean;
}

interface QaPanelProps {
  courseId: string;
  documents: StudyDocument[];
  onInspectCitation: (citation: Citation) => void;
  onJumpToDocuments: () => void;
  onUsageChange: (usage: UsageSummary) => void;
  onNavigatePricing: () => void;
}

export const QaPanel = memo(function QaPanel({
  courseId,
  documents,
  onInspectCitation,
  onJumpToDocuments,
  onUsageChange,
  onNavigatePricing,
}: QaPanelProps) {
  const { pushToast } = useToast();
  const [question, setQuestion] = useState<string>('');
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [turns, setTurns] = useState<QaTurn[]>([]);
  const [busy, setBusy] = useState<boolean>(false);

  const readyDocs = useMemo(
    () => documents.filter((d) => d.status === 'ready'),
    [documents],
  );

  const toggleDocFilter = (docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    );
  };

  const askQuestion = async (rawQuestion: string, replaceTurnId?: string) => {
    const trimmed = rawQuestion.trim();
    if (trimmed.length < 2 || busy) return;

    const turnId =
      replaceTurnId ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    setBusy(true);
    if (!replaceTurnId) {
      setQuestion('');
      setTurns((prev) => [
        ...prev,
        { id: turnId, question: trimmed, status: 'loading' },
      ]);
    } else {
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId ? { ...t, status: 'loading', error: undefined } : t,
        ),
      );
    }

    try {
      const activeFilter = selectedDocIds.filter((id) =>
        readyDocs.some((d) => d.id === id),
      );
      const data = await apiFetch<{
        result: GroundedAnswer;
        usage?: UsageSummary;
      }>(`/api/courses/${courseId}/ask`, {
        method: 'POST',
        body: {
          question: trimmed,
          documentIds: activeFilter.length > 0 ? activeFilter : undefined,
        },
      });

      if (data.usage) {
        onUsageChange(data.usage);
      }

      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                status: 'done',
                result: data.result,
                error: undefined,
                limitReached: false,
              }
            : t,
        ),
      );
    } catch (err: unknown) {
      const isLimitReached =
        err instanceof ClientApiError && err.code === 'DAILY_LIMIT_REACHED';
      const message =
        err instanceof ClientApiError
          ? err.message
          : 'Failed to retrieve a grounded answer.';
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? { ...t, status: 'error', error: message, limitReached: isLimitReached }
            : t,
        ),
      );
      pushToast({
        tone: isLimitReached ? 'warning' : 'error',
        title: isLimitReached ? 'Daily question limit reached' : 'Question failed',
        description: message,
        onRetry: isLimitReached ? undefined : () => void askQuestion(trimmed, turnId),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void askQuestion(question);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void askQuestion(question);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Optional document scope selector */}
      {readyDocs.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3 text-xs">
          <span className="font-medium text-slate-600">Search scope:</span>
          <button
            type="button"
            onClick={() => setSelectedDocIds([])}
            className={`min-h-[34px] rounded-md px-2.5 py-1 font-medium transition-colors ${
              selectedDocIds.length === 0
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            All indexed ({readyDocs.length})
          </button>
          {readyDocs.map((doc) => {
            const active = selectedDocIds.includes(doc.id);
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => toggleDocFilter(doc.id)}
                className={`min-h-[34px] max-w-[200px] truncate rounded-md px-2.5 py-1 font-medium transition-colors ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {doc.title}
              </button>
            );
          })}
        </div>
      )}

      {/* Conversation feed */}
      {turns.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
              <FileSearch className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Ask a question from your uploaded material
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Answers are generated strictly from indexed PDFs in this course with
                clickable page citations. If a topic is not in your files, you will see
                “Not found in your uploaded material.”
              </p>
              {readyDocs.length === 0 && (
                <button
                  type="button"
                  onClick={onJumpToDocuments}
                  className="mt-3 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  Upload PDFs in Documents tab
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {turns.map((turn) => (
            <article
              key={turn.id}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-5"
            >
              <div className="border-b border-slate-100 pb-3">
                <p className="text-xs font-medium text-slate-500">Your question</p>
                <p className="mt-1 text-sm font-medium text-slate-900">{turn.question}</p>
              </div>

              {turn.status === 'loading' && (
                <div className="space-y-2.5 py-1" aria-busy="true">
                  <div className="flex items-center gap-2 text-xs text-emerald-700">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Searching indexed pages and verifying citations...
                  </div>
                  <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
                  <div className="h-4 w-5/6 animate-pulse rounded bg-slate-100" />
                  <div className="h-4 w-2/3 animate-pulse rounded bg-slate-100" />
                </div>
              )}

              {turn.status === 'error' && (
                <div
                  role="alert"
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3.5 text-xs ${
                    turn.limitReached
                      ? 'border-amber-200 bg-amber-50/70 text-amber-950'
                      : 'border-red-200 bg-red-50/60 text-red-900'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        turn.limitReached ? 'text-amber-600' : 'text-red-600'
                      }`}
                      aria-hidden="true"
                    />
                    <span>{turn.error}</span>
                  </div>
                  {turn.limitReached ? (
                    <button
                      type="button"
                      onClick={onNavigatePricing}
                      className="inline-flex min-h-[36px] shrink-0 items-center rounded-md bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700"
                    >
                      Upgrade to Pro
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void askQuestion(turn.question, turn.id)}
                      className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1 font-medium text-red-800 hover:bg-red-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Retry
                    </button>
                  )}
                </div>
              )}

              {turn.status === 'done' && turn.result && (
                <div className="space-y-4">
                  <p
                    className={`whitespace-pre-wrap text-sm leading-relaxed ${
                      turn.result.found ? 'text-slate-800' : 'font-medium text-amber-800'
                    }`}
                  >
                    {turn.result.answer}
                  </p>

                  {turn.result.citations.length > 0 && (
                    <div className="space-y-2 border-t border-slate-100 pt-3">
                      <p className="text-xs font-medium text-slate-500">
                        Sources (click to inspect page)
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {turn.result.citations.map((cit, idx) => (
                          <button
                            key={`${cit.documentId}-${cit.page}-${idx}`}
                            type="button"
                            onClick={() => onInspectCitation(cit)}
                            className="inline-flex min-h-[38px] max-w-full items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-left text-xs font-medium text-emerald-900 transition-colors hover:border-emerald-400 hover:bg-emerald-100/70"
                          >
                            <BookOpen className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
                            <span className="truncate">{cit.documentTitle}</span>
                            <span className="shrink-0 font-mono text-[11px] text-emerald-700 tabular-nums">
                              p. {cit.page}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Ask form */}
      <form onSubmit={handleSubmit} className="space-y-2 border-t border-slate-100 pt-4">
        <label htmlFor="grounded-question-input" className="sr-only">
          Ask a question about this course&apos;s uploaded PDFs
        </label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <textarea
            id="grounded-question-input"
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={busy}
            placeholder="Ask a question from your slides or past papers... (Enter to send)"
            className="min-h-[60px] flex-1 resize-y rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={busy || question.trim().length < 2}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
          >
            {busy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Searching...
              </>
            ) : (
              <>
                <Send className="h-4 w-4" aria-hidden="true" />
                Ask
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
});
