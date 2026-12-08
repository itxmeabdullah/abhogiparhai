import { useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { apiFetch, ClientApiError } from '../lib/apiClient';
import type {
  Citation,
  QuizQuestion,
  QuizShortAnswerQuestion,
  StudyDocument,
  UsageSummary,
} from '../types/domain';
import { useToast } from './ToastProvider';

interface ShortAnswerGrade {
  verdict: 'correct' | 'partial' | 'incorrect';
  feedback: string;
  missingPoints: string[];
}

interface QuizPanelProps {
  courseId: string;
  documents: StudyDocument[];
  usage: UsageSummary | null;
  onInspectCitation: (citation: Citation) => void;
  onJumpToDocuments: () => void;
  onUsageChange: (usage: UsageSummary) => void;
  onNavigatePricing: () => void;
}

export function QuizPanel({
  courseId,
  documents,
  usage,
  onInspectCitation,
  onJumpToDocuments,
  onUsageChange,
  onNavigatePricing,
}: QuizPanelProps) {
  const { pushToast } = useToast();
  const readyDocs = documents.filter((d) => d.status === 'ready');

  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [mcqCount, setMcqCount] = useState<number>(3);
  const [shortAnswerCount, setShortAnswerCount] = useState<number>(2);
  const [generating, setGenerating] = useState<boolean>(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [genLimitReached, setGenLimitReached] = useState<boolean>(false);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);

  // Per-question interactive state
  const [mcqSelected, setMcqSelected] = useState<Record<string, number>>({});
  const [mcqChecked, setMcqChecked] = useState<Record<string, boolean>>({});
  const [shortDrafts, setShortDrafts] = useState<Record<string, string>>({});
  const [shortCheckingId, setShortCheckingId] = useState<string | null>(null);
  const [shortGrades, setShortGrades] = useState<Record<string, ShortAnswerGrade>>({});
  const [shortErrors, setShortErrors] = useState<
    Record<string, { message: string; limitReached: boolean }>
  >({});

  const toggleDoc = (docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    );
  };

  const generateQuiz = async () => {
    if (generating || readyDocs.length === 0) return;
    if (mcqCount + shortAnswerCount < 1) {
      pushToast({
        tone: 'warning',
        title: 'Choose at least one question',
        description: 'Select at least 1 MCQ or short-answer question to generate a quiz.',
      });
      return;
    }

    setGenerating(true);
    setGenError(null);
    setGenLimitReached(false);
    try {
      const validIds = selectedDocIds.filter((id) => readyDocs.some((d) => d.id === id));
      const data = await apiFetch<{ questions: QuizQuestion[]; usage?: UsageSummary }>(
        `/api/courses/${courseId}/quiz`,
        {
          method: 'POST',
          body: {
            documentIds: validIds.length > 0 ? validIds : undefined,
            mcqCount,
            shortAnswerCount,
          },
        },
      );
      if (data.usage) {
        onUsageChange(data.usage);
      }
      setQuestions(data.questions);
      setMcqSelected({});
      setMcqChecked({});
      setShortDrafts({});
      setShortGrades({});
      setShortErrors({});
    } catch (err: unknown) {
      const isLimitReached =
        err instanceof ClientApiError && err.code === 'DAILY_LIMIT_REACHED';
      const message =
        err instanceof ClientApiError
          ? err.message
          : 'Could not generate quiz from your documents.';
      setGenError(message);
      setGenLimitReached(isLimitReached);
      pushToast({
        tone: isLimitReached ? 'warning' : 'error',
        title: isLimitReached ? 'Daily quiz limit reached' : 'Quiz generation failed',
        description: message,
        onRetry: isLimitReached ? undefined : () => void generateQuiz(),
      });
    } finally {
      setGenerating(false);
    }
  };

  const checkShortAnswer = async (q: QuizShortAnswerQuestion) => {
    const draft = (shortDrafts[q.id] ?? '').trim();
    if (draft.length < 2) {
      pushToast({
        tone: 'warning',
        title: 'Write your answer first',
        description: 'Enter a short response before checking against your source page.',
      });
      return;
    }

    setShortCheckingId(q.id);
    setShortErrors((prev) => {
      if (!prev[q.id]) return prev;
      const next = { ...prev };
      delete next[q.id];
      return next;
    });
    try {
      const data = await apiFetch<{ evaluation: ShortAnswerGrade; usage?: UsageSummary }>(
        '/api/quiz/check-answer',
        {
          method: 'POST',
          body: {
            prompt: q.prompt,
            modelAnswer: q.modelAnswer,
            keyPoints: q.keyPoints,
            sourceQuote: q.citation.quote,
            studentAnswer: draft,
          },
        },
      );
      if (data.usage) {
        onUsageChange(data.usage);
      }
      setShortGrades((prev) => ({ ...prev, [q.id]: data.evaluation }));
    } catch (err: unknown) {
      const isLimitReached =
        err instanceof ClientApiError && err.code === 'DAILY_LIMIT_REACHED';
      const message =
        err instanceof ClientApiError
          ? err.message
          : 'Unable to check your answer right now.';
      setShortErrors((prev) => ({
        ...prev,
        [q.id]: { message, limitReached: isLimitReached },
      }));
      pushToast({
        tone: isLimitReached ? 'warning' : 'error',
        title: isLimitReached ? 'Daily grading limit reached' : 'Answer check failed',
        description: message,
        onRetry: isLimitReached ? undefined : () => void checkShortAnswer(q),
      });
    } finally {
      setShortCheckingId(null);
    }
  };

  if (readyDocs.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-6">
        <h2 className="text-sm font-semibold text-slate-900">
          Upload and index PDFs to unlock Quiz Mode
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          Quiz questions are built strictly from indexed pages in this course, with
          every question linked back to its exact source page.
        </p>
        <button
          type="button"
          onClick={onJumpToDocuments}
          className="mt-4 inline-flex min-h-[40px] items-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700"
        >
          Go to Documents
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Quiz configuration */}
      <section className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700">
              Source PDFs ({selectedDocIds.length === 0 ? `All ${readyDocs.length}` : `${selectedDocIds.length} selected`})
            </p>
            <div className="flex flex-wrap gap-2">
              {readyDocs.map((doc) => {
                const active = selectedDocIds.includes(doc.id);
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => toggleDoc(doc.id)}
                    className={`min-h-[36px] max-w-[220px] truncate rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    {doc.title}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label
                htmlFor="mcq-count-select"
                className="block text-xs font-medium text-slate-600"
              >
                MCQs
              </label>
              <select
                id="mcq-count-select"
                value={mcqCount}
                onChange={(e) => setMcqCount(Number(e.target.value))}
                className="mt-1 min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
              >
                {[0, 2, 3, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="short-count-select"
                className="block text-xs font-medium text-slate-600"
              >
                Short answers
              </label>
              <select
                id="short-count-select"
                value={shortAnswerCount}
                onChange={(e) => setShortAnswerCount(Number(e.target.value))}
                className="mt-1 min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
              >
                {[0, 1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col items-start gap-1 sm:items-end">
              {usage?.byKind?.quiz && (
                <p className="text-xs text-slate-500">
                  Quizzes left today:{' '}
                  <span className="font-mono font-medium text-slate-800 tabular-nums">
                    {usage.byKind.quiz.remaining}/{usage.byKind.quiz.limit}
                  </span>
                </p>
              )}
              <button
                type="button"
                disabled={generating || mcqCount + shortAnswerCount < 1}
                onClick={() => void generateQuiz()}
                className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
              >
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Generating quiz...
                  </>
                ) : (
                  <>
                    <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                    {questions.length > 0 ? 'Regenerate quiz' : 'Generate quiz'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </section>

      {generating && (
        <div className="space-y-3" aria-busy="true">
          <div className="h-36 animate-pulse rounded-xl border border-slate-200 bg-white" />
          <div className="h-36 animate-pulse rounded-xl border border-slate-200 bg-white" />
        </div>
      )}

      {genError && !generating && (
        <div
          role="alert"
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-xs ${
            genLimitReached
              ? 'border-amber-200 bg-amber-50/70 text-amber-950'
              : 'border-red-200 bg-red-50/60 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                genLimitReached ? 'text-amber-600' : 'text-red-600'
              }`}
              aria-hidden="true"
            />
            <span>{genError}</span>
          </div>
          {genLimitReached ? (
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
              onClick={() => void generateQuiz()}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1 font-medium text-red-800 hover:bg-red-50"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      )}

      {/* Rendered quiz questions */}
      {!generating && questions.length > 0 && (
        <ol className="space-y-5">
          {questions.map((q, idx) => (
            <li
              key={q.id}
              className="rounded-xl border border-slate-200 bg-white p-5"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-mono text-xs text-slate-500 tabular-nums">
                  Question {idx + 1} · {q.type === 'mcq' ? 'Multiple choice' : 'Short answer'}
                </p>
                <button
                  type="button"
                  onClick={() => onInspectCitation(q.citation)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-xs font-medium text-emerald-900 transition-colors hover:bg-emerald-100"
                >
                  <BookOpen className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  <span className="max-w-[180px] truncate">{q.citation.documentTitle}</span>
                  <span className="font-mono text-[11px] tabular-nums">
                    p. {q.citation.page}
                  </span>
                </button>
              </div>

              <h3 className="mt-2 text-sm font-semibold leading-snug text-slate-900">
                {q.prompt}
              </h3>

              {q.type === 'mcq' ? (
                <div className="mt-4 space-y-2">
                  {q.options.map((opt, optIdx) => {
                    const chosen = mcqSelected[q.id] === optIdx;
                    const checked = Boolean(mcqChecked[q.id]);
                    const isCorrect = optIdx === q.correctIndex;

                    let optionStyle =
                      'border-slate-200 bg-white text-slate-800 hover:border-slate-300';
                    if (checked) {
                      if (isCorrect) {
                        optionStyle =
                          'border-emerald-500 bg-emerald-50/70 text-emerald-950 font-medium';
                      } else if (chosen && !isCorrect) {
                        optionStyle = 'border-red-400 bg-red-50/70 text-red-900';
                      } else {
                        optionStyle = 'border-slate-200 bg-slate-50/60 text-slate-500';
                      }
                    } else if (chosen) {
                      optionStyle = 'border-emerald-600 bg-emerald-50/40 text-slate-900';
                    }

                    return (
                      <button
                        key={optIdx}
                        type="button"
                        disabled={checked}
                        onClick={() =>
                          setMcqSelected((prev) => ({ ...prev, [q.id]: optIdx }))
                        }
                        className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left text-sm transition-colors ${optionStyle}`}
                      >
                        <span className="font-mono text-xs font-medium text-slate-500">
                          {String.fromCharCode(65 + optIdx)}.
                        </span>
                        <span className="flex-1">{opt}</span>
                      </button>
                    );
                  })}

                  <div className="pt-2">
                    {!mcqChecked[q.id] ? (
                      <button
                        type="button"
                        disabled={mcqSelected[q.id] === undefined}
                        onClick={() =>
                          setMcqChecked((prev) => ({ ...prev, [q.id]: true }))
                        }
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
                      >
                        Check my answer
                      </button>
                    ) : (
                      <div
                        className={`rounded-lg border p-3.5 text-xs leading-relaxed ${
                          mcqSelected[q.id] === q.correctIndex
                            ? 'border-emerald-200 bg-emerald-50/60 text-emerald-950'
                            : 'border-amber-200 bg-amber-50/60 text-amber-950'
                        }`}
                      >
                        <p className="font-semibold">
                          {mcqSelected[q.id] === q.correctIndex
                            ? 'Correct'
                            : `Incorrect — correct option is ${String.fromCharCode(65 + q.correctIndex)}`}
                        </p>
                        <p className="mt-1">{q.explanation}</p>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  <label htmlFor={`short-answer-${q.id}`} className="sr-only">
                    Your answer for question {idx + 1}
                  </label>
                  <textarea
                    id={`short-answer-${q.id}`}
                    rows={3}
                    value={shortDrafts[q.id] ?? ''}
                    onChange={(e) =>
                      setShortDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                    }
                    placeholder="Write your short answer based on your notes..."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
                  />

                  <button
                    type="button"
                    disabled={
                      shortCheckingId === q.id || (shortDrafts[q.id] ?? '').trim().length < 2
                    }
                    onClick={() => void checkShortAnswer(q)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    {shortCheckingId === q.id ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        Checking against source...
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Check my answer
                      </>
                    )}
                  </button>

                  {shortErrors[q.id] && (
                    <div
                      role="alert"
                      className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-xs ${
                        shortErrors[q.id]?.limitReached
                          ? 'border-amber-200 bg-amber-50/70 text-amber-950'
                          : 'border-red-200 bg-red-50/60 text-red-900'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <AlertCircle
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            shortErrors[q.id]?.limitReached
                              ? 'text-amber-600'
                              : 'text-red-600'
                          }`}
                          aria-hidden="true"
                        />
                        <span>{shortErrors[q.id]?.message}</span>
                      </div>
                      {shortErrors[q.id]?.limitReached ? (
                        <button
                          type="button"
                          onClick={onNavigatePricing}
                          className="inline-flex min-h-[34px] shrink-0 items-center rounded-md bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700"
                        >
                          Upgrade to Pro
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void checkShortAnswer(q)}
                          className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1 font-medium text-red-800 hover:bg-red-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          Retry
                        </button>
                      )}
                    </div>
                  )}

                  {shortGrades[q.id] && (
                    <div
                      className={`space-y-2 rounded-lg border p-3.5 text-xs leading-relaxed ${
                        shortGrades[q.id]?.verdict === 'correct'
                          ? 'border-emerald-200 bg-emerald-50/60 text-emerald-950'
                          : shortGrades[q.id]?.verdict === 'partial'
                            ? 'border-amber-200 bg-amber-50/60 text-amber-950'
                            : 'border-red-200 bg-red-50/60 text-red-950'
                      }`}
                    >
                      <p className="font-semibold">
                        {shortGrades[q.id]?.verdict === 'correct'
                          ? 'Correct'
                          : shortGrades[q.id]?.verdict === 'partial'
                            ? 'Partially correct'
                            : 'Needs review'}
                      </p>
                      <p>{shortGrades[q.id]?.feedback}</p>

                      {(shortGrades[q.id]?.missingPoints.length ?? 0) > 0 && (
                        <div>
                          <p className="font-medium">Missed key points:</p>
                          <ul className="mt-1 list-disc pl-4">
                            {shortGrades[q.id]?.missingPoints.map((pt, pIdx) => (
                              <li key={pIdx}>{pt}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div className="border-t border-slate-200/70 pt-2 text-slate-700">
                        <span className="font-medium text-slate-900">Reference answer: </span>
                        {q.modelAnswer}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
