import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Clock,
  Copy,
  ImageUp,
  Loader2,
  LogIn,
  ShieldCheck,
} from 'lucide-react';
import type { UseAuthResult } from '../hooks/useAuth';
import { apiFetch, ClientApiError } from '../lib/apiClient';
import { supabase } from '../lib/supabaseClient';
import type {
  PaymentConfigInfo,
  PaymentMethod,
  PaymentSubmission,
  UsageSummary,
} from '../types/domain';
import { useToast } from './ToastProvider';

interface PricingPageProps {
  auth: UseAuthResult;
  usage: UsageSummary | null;
  onUsageChange: (usage: UsageSummary) => void;
}

const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function formatDateLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-PK', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

function methodLabel(method: PaymentMethod): string {
  switch (method) {
    case 'jazzcash':
      return 'JazzCash';
    case 'easypaisa':
      return 'Easypaisa';
    case 'bank':
      return 'Bank transfer';
  }
}

export function PricingPage({ auth, usage, onUsageChange }: PricingPageProps) {
  const { pushToast } = useToast();
  const [config, setConfig] = useState<PaymentConfigInfo | null>(null);
  const [loadingConfig, setLoadingConfig] = useState<boolean>(true);
  const [submissions, setSubmissions] = useState<PaymentSubmission[]>([]);
  const [loadingMine, setLoadingMine] = useState<boolean>(false);

  const [method, setMethod] = useState<PaymentMethod>('jazzcash');
  const [referenceId, setReferenceId] = useState<string>('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const loadConfig = useCallback(async () => {
    setLoadingConfig(true);
    try {
      const data = await apiFetch<{ config: PaymentConfigInfo }>(
        '/api/payments/config',
        { requireAuth: false },
      );
      setConfig(data.config);
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Failed to load plan details',
        description:
          err instanceof ClientApiError
            ? err.message
            : 'Could not fetch payment details.',
        onRetry: () => void loadConfig(),
      });
    } finally {
      setLoadingConfig(false);
    }
  }, [pushToast]);

  const loadMine = useCallback(async () => {
    if (!auth.user) {
      setSubmissions([]);
      return;
    }
    setLoadingMine(true);
    try {
      const data = await apiFetch<{
        usage: UsageSummary;
        submissions: PaymentSubmission[];
      }>('/api/payments/mine');
      setSubmissions(data.submissions);
      onUsageChange(data.usage);
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Failed to load your payment status',
        description:
          err instanceof ClientApiError
            ? err.message
            : 'Could not fetch payment history.',
        onRetry: () => void loadMine(),
      });
    } finally {
      setLoadingMine(false);
    }
  }, [auth.user, onUsageChange, pushToast]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    void loadMine();
  }, [loadMine]);

  const copyValue = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      pushToast({
        tone: 'info',
        title: `${label} copied`,
        description: value,
      });
    } catch {
      pushToast({
        tone: 'warning',
        title: 'Clipboard unavailable',
        description: `Copy manually: ${value}`,
      });
    }
  };

  const handleSubmitProof = async (e: FormEvent) => {
    e.preventDefault();
    if (!auth.user || !supabase || !config) return;

    const cleanRef = referenceId.trim();
    if (cleanRef.length < 3) {
      pushToast({
        tone: 'warning',
        title: 'Enter your transaction reference',
        description: 'Add the TID or bank reference number shown on your receipt.',
      });
      return;
    }
    if (!receiptFile) {
      pushToast({
        tone: 'warning',
        title: 'Attach payment screenshot',
        description: 'Upload a PNG, JPG, or WebP screenshot of your transfer receipt.',
      });
      return;
    }
    if (!ALLOWED_IMAGE_TYPES.has(receiptFile.type)) {
      pushToast({
        tone: 'error',
        title: 'Unsupported file format',
        description: 'Please upload a PNG, JPG, or WebP image.',
      });
      return;
    }
    if (receiptFile.size > MAX_RECEIPT_BYTES) {
      pushToast({
        tone: 'error',
        title: 'Screenshot too large',
        description: 'Receipt screenshot must be 5 MB or smaller.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const ext =
        receiptFile.type === 'image/png'
          ? 'png'
          : receiptFile.type === 'image/webp'
            ? 'webp'
            : 'jpg';
      const receiptPath = `${auth.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

      const uploadRes = await supabase.storage
        .from('payment-receipts')
        .upload(receiptPath, receiptFile, {
          contentType: receiptFile.type,
          upsert: false,
        });

      if (uploadRes.error) {
        throw new Error(
          `Receipt upload failed: ${uploadRes.error.message}. Ensure migration 003_payments_and_grants.sql has been applied.`,
        );
      }

      const res = await apiFetch<{ submission: PaymentSubmission }>(
        '/api/payments/submissions',
        {
          method: 'POST',
          body: {
            method,
            referenceId: cleanRef,
            amountPkr: config.proPricePkr,
            receiptPath,
          },
        },
      );

      setSubmissions((prev) => [res.submission, ...prev]);
      setReferenceId('');
      setReceiptFile(null);
      pushToast({
        tone: 'success',
        title: 'Payment receipt submitted',
        description:
          'Status is Pending review. Your Pro limit activates once an admin approves the receipt.',
      });
    } catch (err: unknown) {
      const message =
        err instanceof ClientApiError || err instanceof Error
          ? err.message
          : 'Could not submit payment proof.';
      pushToast({
        tone: 'error',
        title: 'Submission failed',
        description: message,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const isConfiguredVal = (val?: string) => {
    const trimmed = (val ?? '').trim();
    return trimmed.length > 0 && trimmed !== '-' && trimmed.toLowerCase() !== 'n/a';
  };

  const hasJazzCash = isConfiguredVal(config?.jazzcash.number);
  const hasEasypaisa = isConfiguredVal(config?.easypaisa.number);
  const hasBank =
    isConfiguredVal(config?.bank.accountNumber) || isConfiguredVal(config?.bank.iban);
  const anyChannelConfigured = hasJazzCash || hasEasypaisa || hasBank;

  return (
    <main className="mx-auto max-w-5xl space-y-10 px-4 py-10 sm:px-6">
      <header className="max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">
          Transparent study plans
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Start free with 5 grounded questions every day. Upgrade to Pro via manual
          JazzCash, Easypaisa, or local bank transfer—verified by a human admin before
          activation.
        </p>
      </header>

      {/* Plan comparison */}
      <section aria-label="Plan comparison" className="grid gap-6 md:grid-cols-2">
        <article className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <p className="text-xs font-medium text-slate-500">For everyday revision</p>
            <h2 className="mt-1 text-xl font-semibold text-slate-900">Free</h2>
            <p className="mt-3 flex items-baseline gap-1.5 text-slate-900">
              <span className="text-sm font-semibold text-slate-500">PKR</span>
              <span className="font-mono text-3xl font-semibold tabular-nums">0</span>
              <span className="text-xs font-normal text-slate-500">/ month</span>
            </p>
            <ul className="mt-5 space-y-2.5 text-sm text-slate-700">
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>
                  <span className="font-mono font-medium tabular-nums">
                    {config?.freeDailyLimit ?? 5}
                  </span>{' '}
                  grounded questions per day
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>Browser PDF upload, scanned-page OCR &amp; page citations</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>MCQ &amp; short-answer quiz mode from your files</span>
              </li>
            </ul>
          </div>

          {usage && usage.plan === 'free' && (
            <p className="mt-6 border-t border-slate-100 pt-4 text-xs text-slate-500">
              Current plan ·{' '}
              <span className="font-mono tabular-nums">
                {usage.remaining}/{usage.limit}
              </span>{' '}
              questions left today
            </p>
          )}
        </article>

        <article className="flex flex-col justify-between rounded-xl border border-emerald-200 bg-white p-6">
          <div>
            <p className="text-xs font-medium text-emerald-700">For exam season &amp; tutors</p>
            <h2 className="mt-1 text-xl font-semibold text-slate-900">Pro (30 days)</h2>
            <p className="mt-3 flex items-baseline gap-1.5 text-slate-900">
              <span className="text-sm font-semibold text-slate-500">PKR</span>
              <span className="font-mono text-3xl font-semibold tabular-nums">
                {config?.proPricePkr.toLocaleString('en-PK') ?? '999'}
              </span>
              <span className="text-xs font-normal text-slate-500">/ 30 days</span>
            </p>
            <ul className="mt-5 space-y-2.5 text-sm text-slate-700">
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>
                  <span className="font-mono font-medium tabular-nums">
                    {config?.proDailyLimit ?? 100}
                  </span>{' '}
                  grounded questions per day
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>Full access to Q&amp;A, scanned-page OCR &amp; Quiz Mode</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>Pay locally via JazzCash, Easypaisa, or Bank Transfer</span>
              </li>
            </ul>
          </div>

          {usage && usage.plan === 'pro' && usage.paidUntil && (
            <p className="mt-6 border-t border-emerald-100 pt-4 text-xs font-medium text-emerald-800">
              Active Pro plan through {formatDateLabel(usage.paidUntil)} ·{' '}
              <span className="font-mono tabular-nums">
                {usage.remaining}/{usage.limit}
              </span>{' '}
              questions left today
            </p>
          )}
        </article>
      </section>

      {/* Manual transfer instructions & receipt submission */}
      <section className="grid gap-6 lg:grid-cols-2">
        {/* Step 1: Transfer details from env vars */}
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              01. Send PKR {config?.proPricePkr.toLocaleString('en-PK') ?? '999'} manually
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Transfer to one of the official accounts below, then take a screenshot of
              your confirmation screen.
            </p>
          </div>

          {loadingConfig ? (
            <div className="space-y-3" aria-busy="true">
              <div className="h-20 animate-pulse rounded-lg bg-slate-100" />
              <div className="h-20 animate-pulse rounded-lg bg-slate-100" />
            </div>
          ) : !anyChannelConfigured ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 text-xs leading-relaxed text-amber-950">
              Payment account details have not been configured in environment variables
              yet. Set <code className="font-mono">VITE_PAYMENT_JAZZCASH_NUMBER</code>,{' '}
              <code className="font-mono">VITE_PAYMENT_EASYPAISA_NUMBER</code>, or{' '}
              <code className="font-mono">VITE_PAYMENT_BANK_ACCOUNT</code> in Netlify
              environment settings.
            </div>
          ) : (
            <div className="space-y-3">
              {hasJazzCash && config && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-900">JazzCash</p>
                    <button
                      type="button"
                      onClick={() => void copyValue('JazzCash number', config.jazzcash.number)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy
                    </button>
                  </div>
                  <p className="mt-1 font-mono text-sm font-medium text-slate-900 tabular-nums">
                    {config.jazzcash.number}
                  </p>
                  {config.jazzcash.title && (
                    <p className="mt-0.5 text-xs text-slate-600">
                      Account title: {config.jazzcash.title}
                    </p>
                  )}
                </div>
              )}

              {hasEasypaisa && config && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-900">Easypaisa</p>
                    <button
                      type="button"
                      onClick={() => void copyValue('Easypaisa number', config.easypaisa.number)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy
                    </button>
                  </div>
                  <p className="mt-1 font-mono text-sm font-medium text-slate-900 tabular-nums">
                    {config.easypaisa.number}
                  </p>
                  {config.easypaisa.title && (
                    <p className="mt-0.5 text-xs text-slate-600">
                      Account title: {config.easypaisa.title}
                    </p>
                  )}
                </div>
              )}

              {hasBank && config && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-900">
                      {isConfiguredVal(config.bank.bankName)
                        ? config.bank.bankName
                        : 'Bank Transfer'}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void copyValue(
                          'Bank account',
                          isConfiguredVal(config.bank.iban)
                            ? config.bank.iban
                            : config.bank.accountNumber,
                        )
                      }
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy
                    </button>
                  </div>
                  {isConfiguredVal(config.bank.accountNumber) && (
                    <p className="mt-1 font-mono text-sm font-medium text-slate-900 tabular-nums">
                      Account: {config.bank.accountNumber}
                    </p>
                  )}
                  {isConfiguredVal(config.bank.iban) && (
                    <p className="mt-0.5 break-all font-mono text-xs text-slate-700">
                      IBAN: {config.bank.iban}
                    </p>
                  )}
                  {isConfiguredVal(config.bank.title) && (
                    <p className="mt-0.5 text-xs text-slate-600">
                      Account title: {config.bank.title}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Step 2: Upload receipt screenshot */}
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-900">
            02. Upload receipt screenshot
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            Receipts enter <span className="font-medium text-slate-900">Pending</span>{' '}
            status until manually verified. No plan is activated automatically.
          </p>

          {!auth.user ? (
            <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-5 text-center">
              <p className="text-sm text-slate-700">
                Sign in with Google to attach your payment receipt to your account.
              </p>
              <button
                type="button"
                disabled={auth.signingIn}
                onClick={() => void auth.signInWithGoogle()}
                className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                {auth.signingIn ? 'Redirecting...' : 'Sign in with Google'}
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmitProof(e)} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="payment-method-select"
                  className="block text-xs font-medium text-slate-700"
                >
                  Transfer method
                </label>
                <select
                  id="payment-method-select"
                  value={method}
                  onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                >
                  <option value="jazzcash">JazzCash</option>
                  <option value="easypaisa">Easypaisa</option>
                  <option value="bank">Bank transfer</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="payment-reference-input"
                  className="block text-xs font-medium text-slate-700"
                >
                  Transaction ID / Reference (TID)
                </label>
                <input
                  id="payment-reference-input"
                  type="text"
                  required
                  minLength={3}
                  maxLength={100}
                  value={referenceId}
                  onChange={(e) => setReferenceId(e.target.value)}
                  placeholder="e.g. TID-0948271645"
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="payment-receipt-file"
                  className="block text-xs font-medium text-slate-700"
                >
                  Receipt screenshot (PNG, JPG, or WebP · max 5 MB)
                </label>
                <input
                  id="payment-receipt-file"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
                  className="mt-1 block w-full cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-emerald-50 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-emerald-800 hover:file:bg-emerald-100"
                />
                {receiptFile && (
                  <p className="mt-1 text-xs text-slate-500">
                    Selected: {receiptFile.name} (
                    <span className="font-mono tabular-nums">
                      {Math.round(receiptFile.size / 1024)} KB
                    </span>
                    )
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting || !receiptFile || referenceId.trim().length < 3}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Uploading receipt...
                  </>
                ) : (
                  <>
                    <ImageUp className="h-4 w-4" aria-hidden="true" />
                    Submit receipt for review
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Student's submission status history */}
      {auth.user && (
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">
              Your payment submissions
            </h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {submissions.length}
            </span>
          </div>

          {loadingMine ? (
            <div className="mt-4 h-16 animate-pulse rounded-lg bg-slate-100" />
          ) : submissions.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">
              No payment receipts submitted yet.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100">
              {submissions.map((sub) => (
                <li
                  key={sub.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                >
                  <div>
                    <p className="font-medium text-slate-900">
                      {methodLabel(sub.method)} ·{' '}
                      <span className="font-mono tabular-nums">
                        PKR {sub.amountPkr.toLocaleString('en-PK')}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Ref <span className="font-mono">{sub.referenceId}</span> · Submitted{' '}
                      {formatDateLabel(sub.createdAt)}
                    </p>
                    {sub.adminNote && (
                      <p className="mt-1 text-xs text-slate-600">
                        Admin note: {sub.adminNote}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    {sub.status === 'approved' ? (
                      <>
                        <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                        <span className="text-emerald-700">Approved</span>
                      </>
                    ) : sub.status === 'rejected' ? (
                      <span className="text-red-700">Rejected</span>
                    ) : (
                      <>
                        <Clock className="h-4 w-4 text-amber-600" aria-hidden="true" />
                        <span className="text-amber-700">Pending review</span>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
