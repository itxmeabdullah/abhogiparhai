import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { apiFetch, ClientApiError } from '../lib/apiClient';
import type { PaymentStatus, PaymentSubmission } from '../types/domain';
import { useToast } from './ToastProvider';

interface AdminPageProps {
  isAdmin: boolean;
  onApprovedRefresh: () => void;
}

type StatusFilter = 'pending' | 'approved' | 'rejected' | 'all';

function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-PK', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return iso;
  }
}

export function AdminPage({ isAdmin, onApprovedRefresh }: AdminPageProps) {
  const { pushToast } = useToast();
  const [filter, setFilter] = useState<StatusFilter>('pending');
  const [submissions, setSubmissions] = useState<PaymentSubmission[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [daysById, setDaysById] = useState<Record<string, number>>({});
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const loadSubmissions = useCallback(
    async (statusFilter: StatusFilter) => {
      if (!isAdmin) return;
      setLoading(true);
      setError(null);
      try {
        const data = await apiFetch<{ submissions: PaymentSubmission[] }>(
          `/api/admin/payments?status=${statusFilter}`,
        );
        setSubmissions(data.submissions);
      } catch (err: unknown) {
        const message =
          err instanceof ClientApiError
            ? err.message
            : 'Could not load payment queue.';
        setError(message);
        pushToast({
          tone: 'error',
          title: 'Failed to load admin queue',
          description: message,
          onRetry: () => void loadSubmissions(statusFilter),
        });
      } finally {
        setLoading(false);
      }
    },
    [isAdmin, pushToast],
  );

  useEffect(() => {
    void loadSubmissions(filter);
  }, [filter, loadSubmissions]);

  const handleReview = async (
    submission: PaymentSubmission,
    decision: Exclude<PaymentStatus, 'pending'>,
  ) => {
    setBusyId(submission.id);
    try {
      const durationDays = daysById[submission.id] ?? 30;
      const adminNote = (notes[submission.id] ?? '').trim();

      const res = await apiFetch<{
        approved: boolean;
        paidUntil?: string | null;
      }>(`/api/admin/payments/${submission.id}/review`, {
        method: 'POST',
        body: {
          decision,
          durationDays,
          adminNote: adminNote || undefined,
        },
      });

      pushToast({
        tone: decision === 'approved' ? 'success' : 'info',
        title:
          decision === 'approved'
            ? 'Payment approved'
            : 'Payment submission rejected',
        description:
          decision === 'approved' && res.paidUntil
            ? `${submission.userEmail} upgraded until ${formatTimestamp(res.paidUntil)}.`
            : `${submission.userEmail} submission marked ${decision}.`,
      });

      onApprovedRefresh();
      await loadSubmissions(filter);
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Review action failed',
        description:
          err instanceof ClientApiError ? err.message : 'Unexpected server error.',
      });
    } finally {
      setBusyId(null);
    }
  };

  if (!isAdmin) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-14 sm:px-6">
        <div className="rounded-xl border border-red-200 bg-white p-6">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
            <div>
              <h1 className="text-lg font-semibold text-slate-900">
                Admin access denied
              </h1>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">
                This page is gated server-side by the{' '}
                <code className="font-mono text-xs text-slate-800">ADMIN_EMAILS</code>{' '}
                environment variable. Your signed-in email is not authorized.
              </p>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Manual payment approvals
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Verify JazzCash, Easypaisa, and bank transfer receipts before setting{' '}
            <code className="font-mono text-slate-700">subscriptions.paid_until</code>.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="tablist"
            aria-label="Filter submissions by status"
            className="flex items-center gap-1 rounded-lg bg-slate-100 p-1"
          >
            {(['pending', 'approved', 'rejected', 'all'] as const).map((tab) => (
              <button
                key={tab}
                role="tab"
                type="button"
                aria-selected={filter === tab}
                onClick={() => setFilter(tab)}
                className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors ${
                  filter === tab
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadSubmissions(filter)}
            aria-label="Refresh submissions"
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {loading ? (
        <div className="space-y-3" aria-busy="true">
          <div className="h-32 animate-pulse rounded-xl border border-slate-200 bg-white" />
          <div className="h-32 animate-pulse rounded-xl border border-slate-200 bg-white" />
        </div>
      ) : error ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50/60 p-4 text-xs text-red-900">
          {error}
        </div>
      ) : submissions.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-sm font-medium text-slate-900">
            No {filter === 'all' ? '' : `${filter} `}payment submissions
          </p>
          <p className="mt-1 text-xs text-slate-500">
            New student receipt uploads will appear here for manual verification.
          </p>
        </div>
      ) : (
        <ul className="space-y-4">
          {submissions.map((sub) => {
            const isWorking = busyId === sub.id;
            const days = daysById[sub.id] ?? 30;
            return (
              <li
                key={sub.id}
                className="rounded-xl border border-slate-200 bg-white p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-900">
                      {sub.userEmail}
                    </p>
                    <p className="text-xs text-slate-600">
                      <span className="uppercase">{sub.method}</span> ·{' '}
                      <span className="font-mono font-medium text-slate-900 tabular-nums">
                        PKR {sub.amountPkr.toLocaleString('en-PK')}
                      </span>{' '}
                      · TID <span className="font-mono text-slate-900">{sub.referenceId}</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      Submitted {formatTimestamp(sub.createdAt)} · Status:{' '}
                      <span
                        className={
                          sub.status === 'approved'
                            ? 'font-medium text-emerald-700'
                            : sub.status === 'rejected'
                              ? 'font-medium text-red-700'
                              : 'font-medium text-amber-700'
                        }
                      >
                        {sub.status}
                      </span>
                    </p>
                    {sub.reviewedBy && sub.reviewedAt && (
                      <p className="text-xs text-slate-500">
                        Reviewed by {sub.reviewedBy} on {formatTimestamp(sub.reviewedAt)}
                      </p>
                    )}
                    {sub.adminNote && (
                      <p className="text-xs text-slate-600">Note: {sub.adminNote}</p>
                    )}
                  </div>

                  {sub.receiptSignedUrl ? (
                    <button
                      type="button"
                      onClick={() => setPreviewUrl(sub.receiptSignedUrl ?? null)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      Inspect receipt
                    </button>
                  ) : (
                    <span className="text-xs text-amber-700">
                      Receipt URL unavailable
                    </span>
                  )}
                </div>

                {sub.status === 'pending' && (
                  <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-slate-100 pt-4">
                    <div>
                      <label
                        htmlFor={`days-${sub.id}`}
                        className="block text-[11px] font-medium text-slate-600"
                      >
                        Pro days
                      </label>
                      <input
                        id={`days-${sub.id}`}
                        type="number"
                        min={1}
                        max={365}
                        value={days}
                        onChange={(e) =>
                          setDaysById((prev) => ({
                            ...prev,
                            [sub.id]: Math.max(1, Math.min(365, Number(e.target.value) || 30)),
                          }))
                        }
                        className="mt-1 min-h-[40px] w-20 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                      />
                    </div>

                    <div className="min-w-[180px] flex-1">
                      <label
                        htmlFor={`note-${sub.id}`}
                        className="block text-[11px] font-medium text-slate-600"
                      >
                        Admin note (optional)
                      </label>
                      <input
                        id={`note-${sub.id}`}
                        type="text"
                        value={notes[sub.id] ?? ''}
                        onChange={(e) =>
                          setNotes((prev) => ({ ...prev, [sub.id]: e.target.value }))
                        }
                        placeholder="Verified in JazzCash statement"
                        className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isWorking}
                        onClick={() => void handleReview(sub, 'approved')}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {isWorking ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Approve (+{days}d)
                      </button>
                      <button
                        type="button"
                        disabled={isWorking}
                        onClick={() => void handleReview(sub, 'rejected')}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Reject
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Receipt screenshot lightbox */}
      {previewUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Receipt screenshot preview"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          onClick={() => setPreviewUrl(null)}
        >
          <div
            className="max-h-[90vh] max-w-2xl overflow-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-4">
              <p className="text-xs font-medium text-slate-700">
                Uploaded transfer receipt
              </p>
              <button
                type="button"
                onClick={() => setPreviewUrl(null)}
                className="min-h-[34px] rounded-md border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
            <img
              src={previewUrl}
              alt="Student payment transfer receipt"
              referrerPolicy="no-referrer"
              className="max-h-[75vh] w-auto rounded-lg border border-slate-200 object-contain"
            />
          </div>
        </div>
      )}
    </main>
  );
}
