import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckSquare,
  FileText,
  LogIn,
} from 'lucide-react';
import type { UseAuthResult } from '../hooks/useAuth';
import { apiFetch } from '../lib/apiClient';
import type { AppView, HealthResponse, PaymentConfigInfo } from '../types/domain';

interface AuthGateLandingProps {
  auth: UseAuthResult;
  health: HealthResponse | null;
  onNavigate: (view: AppView) => void;
}

type DemoStepId = 'upload' | 'qa' | 'quiz';

const DEMO_STEPS: ReadonlyArray<{
  id: DemoStepId;
  number: string;
  title: string;
  summary: string;
}> = [
  {
    id: 'upload',
    number: '01',
    title: 'Upload PDFs & detect scans',
    summary: 'Extract text page-by-page in the browser and flag scanned slides for optional OCR.',
  },
  {
    id: 'qa',
    number: '02',
    title: 'Ask with page citations',
    summary: 'Click any source chip to inspect the exact slide, or see an honest "Not found" reply.',
  },
  {
    id: 'quiz',
    number: '03',
    title: 'Drill cited MCQs & short answers',
    summary: 'Generate exam practice strictly from your uploaded handouts and grade your responses.',
  },
];

export function AuthGateLanding({
  auth,
  health,
  onNavigate,
}: AuthGateLandingProps) {
  const [activeStep, setActiveStep] = useState<DemoStepId>('upload');
  const [pricingInfo, setPricingInfo] = useState<PaymentConfigInfo | null>(null);
  const [demoMcqChoice, setDemoMcqChoice] = useState<number | null>(null);

  useEffect(() => {
    apiFetch<{ config: PaymentConfigInfo }>('/api/payments/config', {
      requireAuth: false,
    })
      .then((res) => setPricingInfo(res.config))
      .catch(() => {
        setPricingInfo(null);
      });
  }, []);

  const freeLimit = pricingInfo?.freeDailyLimit ?? 5;
  const proLimit = pricingInfo?.proDailyLimit ?? 100;
  const proPricePkr = pricingInfo?.proPricePkr ?? 999;

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-16">
      {/* Hero */}
      <section className="max-w-3xl">
        <p className="text-sm font-medium text-emerald-700">
          Built for Pakistani university students &amp; tutors
        </p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          Study answers and quizzes grounded strictly in your own PDFs.
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
          Upload your lecture slides, handouts, and past papers. Every answer cites
          the exact document and page number—and if your files do not cover a topic,
          Ab Hogi Parhai tells you instead of inventing an answer.
        </p>

        {auth.authError && (
          <p role="alert" className="mt-4 text-sm font-medium text-red-600">
            {auth.authError}
          </p>
        )}

        <div className="mt-7 flex flex-wrap items-center gap-3">
          {auth.user ? (
            <button
              type="button"
              onClick={() => onNavigate('workspace')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-700"
            >
              Open Study Workspace
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              disabled={auth.signingIn}
              onClick={() => void auth.signInWithGoogle()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              {auth.signingIn ? 'Redirecting to Google...' : 'Sign in with Google'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('pricing')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            View PKR Plans
          </button>
        </div>

        {!auth.isConfigured && (
          <p className="mt-4 text-xs text-amber-700">
            Supabase environment variables are not configured yet. Add{' '}
            <code className="font-mono">VITE_SUPABASE_URL</code> and{' '}
            <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> to enable Google
            sign-in.
          </p>
        )}
      </section>

      {/* Interactive 3-step demo */}
      <section
        aria-labelledby="demo-heading"
        className="mt-14 border-t border-slate-200 pt-10"
      >
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <h2
            id="demo-heading"
            className="text-xl font-semibold tracking-tight text-slate-900"
          >
            How a study session works
          </h2>
          <p className="text-xs text-slate-500">
            Interactive sample preview · CS-301 Operating Systems
          </p>
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-[300px_1fr]">
          {/* Step selector */}
          <div
            role="tablist"
            aria-label="Study workflow steps"
            className="flex flex-col gap-2"
          >
            {DEMO_STEPS.map((step) => {
              const selected = activeStep === step.id;
              return (
                <button
                  key={step.id}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  onClick={() => setActiveStep(step.id)}
                  className={`flex min-h-[56px] w-full flex-col rounded-xl border px-4 py-3 text-left transition-colors ${
                    selected
                      ? 'border-emerald-600 bg-emerald-50/50 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                  }`}
                >
                  <span className="font-mono text-xs font-medium text-emerald-700 tabular-nums">
                    Step {step.number}
                  </span>
                  <span className="mt-0.5 text-sm font-semibold text-slate-900">
                    {step.title}
                  </span>
                  <span className="mt-1 text-xs leading-relaxed text-slate-600">
                    {step.summary}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Interactive preview surface */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
            {activeStep === 'upload' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                      <FileText className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        CS301_Deadlocks_Slides.pdf
                      </p>
                      <p className="font-mono text-xs text-slate-500 tabular-nums">
                        42 pages · 39 text pages indexed
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-xs font-medium text-emerald-700">
                    Indexed
                  </span>
                </div>

                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950">
                  <div className="flex items-start gap-2">
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                      aria-hidden="true"
                    />
                    <p className="leading-relaxed">
                      3 scanned or image-only pages detected (p.{' '}
                      <span className="font-mono tabular-nums">12, 18, 35</span>).
                      Run optional single-page Vision OCR only on scanned pages without
                      re-uploading the entire PDF.
                    </p>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-slate-600">
                  PDF text extraction runs locally in your browser so 40+ page decks
                  upload in lightweight chunks without hitting server payload limits.
                </p>
              </div>
            )}

            {activeStep === 'qa' && (
              <div className="space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <p className="text-xs font-medium text-slate-500">Student question</p>
                  <p className="mt-1 text-sm font-semibold text-slate-900">
                    What are the four necessary Coffman conditions for a deadlock?
                  </p>
                </div>

                <p className="text-sm leading-relaxed text-slate-700">
                  According to your lecture deck, deadlock requires all four conditions
                  simultaneously: mutual exclusion, hold and wait, no preemption, and
                  circular wait.
                </p>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <span className="text-xs text-slate-500">Source:</span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-xs font-medium text-emerald-900">
                    <BookOpen className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    CS301_Deadlocks_Slides.pdf
                    <span className="font-mono text-[11px] tabular-nums">p. 14</span>
                  </span>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                  <p className="font-medium text-slate-900">
                    Uncovered question example: “Explain Kubernetes ingress controllers.”
                  </p>
                  <p className="mt-1 font-medium text-amber-800">
                    Not found in your uploaded material.
                  </p>
                </div>
              </div>
            )}

            {activeStep === 'quiz' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    Sample MCQ · Interactive check
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-xs font-medium text-emerald-900">
                    <CheckSquare className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    CS301_Deadlocks_Slides.pdf · p. 19
                  </span>
                </div>

                <p className="text-sm font-semibold text-slate-900">
                  Which strategy prevents circular wait by imposing a total ordering on
                  all resource types?
                </p>

                <div className="space-y-2">
                  {[
                    'Allowing processes to request resources in any arbitrary sequence',
                    'Requiring each process to request resources in strictly increasing order',
                    'Disabling mutual exclusion for non-shareable printers',
                  ].map((option, idx) => {
                    const isPicked = demoMcqChoice === idx;
                    const isRight = idx === 1;
                    let cls =
                      'border-slate-200 bg-white text-slate-800 hover:border-slate-300';
                    if (demoMcqChoice !== null) {
                      if (isRight) {
                        cls = 'border-emerald-500 bg-emerald-50/70 text-emerald-950 font-medium';
                      } else if (isPicked) {
                        cls = 'border-red-400 bg-red-50/70 text-red-900';
                      }
                    }

                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setDemoMcqChoice(idx)}
                        className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs transition-colors sm:text-sm ${cls}`}
                      >
                        <span className="font-mono text-xs text-slate-500">
                          {String.fromCharCode(65 + idx)}.
                        </span>
                        <span>{option}</span>
                      </button>
                    );
                  })}
                </div>

                {demoMcqChoice !== null && (
                  <p className="text-xs text-slate-600">
                    {demoMcqChoice === 1
                      ? 'Correct — ordering resource requests breaks the circular wait cycle (p. 19).'
                      : 'Check option B — imposing a strict numeric ordering prevents cycles in the wait-for graph (p. 19).'}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Transparent Pricing Preview */}
      <section
        aria-labelledby="landing-pricing-heading"
        className="mt-14 border-t border-slate-200 pt-10"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2
              id="landing-pricing-heading"
              className="text-xl font-semibold tracking-tight text-slate-900"
            >
              Simple, local PKR pricing
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Start free every day. Upgrade to Pro via manual JazzCash, Easypaisa, or
              bank transfer with human receipt verification.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('pricing')}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 sm:self-auto"
          >
            Payment details &amp; receipt upload
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <article className="rounded-xl border border-slate-200 bg-white p-6">
            <p className="text-xs font-medium text-slate-500">Everyday revision</p>
            <h3 className="mt-1 text-lg font-semibold text-slate-900">Free</h3>
            <p className="mt-3 flex items-baseline gap-1.5 text-slate-900">
              <span className="text-sm font-semibold text-slate-500">PKR</span>
              <span className="font-mono text-3xl font-semibold tabular-nums">0</span>
              <span className="text-xs font-normal text-slate-500">/ month</span>
            </p>
            <ul className="mt-4 space-y-2 text-sm text-slate-700">
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>
                  <span className="font-mono font-medium tabular-nums">{freeLimit}</span>{' '}
                  grounded questions per day
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>Browser PDF upload, scanned-page OCR &amp; page citations</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>MCQ &amp; short-answer quizzes from your own notes</span>
              </li>
            </ul>
          </article>

          <article className="rounded-xl border border-emerald-200 bg-white p-6">
            <p className="text-xs font-medium text-emerald-700">Exam season &amp; tutors</p>
            <h3 className="mt-1 text-lg font-semibold text-slate-900">Pro (30 days)</h3>
            <p className="mt-3 flex items-baseline gap-1.5 text-slate-900">
              <span className="text-sm font-semibold text-slate-500">PKR</span>
              <span className="font-mono text-3xl font-semibold tabular-nums">
                {proPricePkr.toLocaleString('en-PK')}
              </span>
              <span className="text-xs font-normal text-slate-500">/ 30 days</span>
            </p>
            <ul className="mt-4 space-y-2 text-sm text-slate-700">
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>
                  <span className="font-mono font-medium tabular-nums">{proLimit}</span>{' '}
                  grounded questions per day
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>Full access to Q&amp;A, scanned-page OCR &amp; Quiz Mode</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>Manual JazzCash, Easypaisa, or Bank Transfer approval</span>
              </li>
            </ul>
          </article>
        </div>
      </section>

      {/* Honest configuration readiness check (only when backend keys are missing) */}
      {health && (!health.supabaseConfigured || !health.geminiConfigured) && (
        <section className="mt-10 rounded-xl border border-amber-200 bg-amber-50/60 p-5 text-sm text-amber-950">
          <p className="font-medium">Setup checklist for this deployment</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-amber-900">
            {!health.supabaseConfigured && (
              <li>
                Set <code className="font-mono">SUPABASE_URL</code>,{' '}
                <code className="font-mono">SUPABASE_ANON_KEY</code>, and{' '}
                <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code> on the server
                and apply the SQL migrations in <code className="font-mono">supabase/migrations/</code>.
              </li>
            )}
            {!health.geminiConfigured && (
              <li>
                Set <code className="font-mono">GEMINI_API_KEY</code> on the server to
                enable embeddings, scanned-page OCR, grounded Q&amp;A, and quizzes.
              </li>
            )}
          </ul>
        </section>
      )}

      {/* Quiet footer */}
      <footer className="mt-14 flex flex-col gap-2 border-t border-slate-200 pt-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
        <p>Ab Hogi Parhai · Grounded PDF study workspace</p>
        <p>Answers come strictly from files you upload to your account.</p>
      </footer>
    </main>
  );
}
