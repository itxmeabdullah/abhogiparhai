import { ArrowRight, BookOpen, CheckSquare, FileText, LogIn } from 'lucide-react';
import type { UseAuthResult } from '../hooks/useAuth';
import type { AppView, HealthResponse } from '../types/domain';

interface AuthGateLandingProps {
  auth: UseAuthResult;
  health: HealthResponse | null;
  onNavigate: (view: AppView) => void;
}

export function AuthGateLanding({
  auth,
  health,
  onNavigate,
}: AuthGateLandingProps) {
  return (
    <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-20">
      {/* Hero section */}
      <section className="max-w-3xl">
        <p className="text-sm font-medium text-emerald-700">
          Built for Pakistani university students &amp; tutors
        </p>
        <h1 className="mt-3 text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          Study answers and quizzes grounded strictly in your own PDFs.
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
          Upload your lecture slides, handouts, and past papers. Every answer cites
          the exact document and page number—and if your files do not cover a topic,
          Ab Hogi Parhai says so instead of guessing.
        </p>

        {auth.authError && (
          <p role="alert" className="mt-4 text-sm font-medium text-red-600">
            {auth.authError}
          </p>
        )}

        <div className="mt-8 flex flex-wrap items-center gap-4">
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
            View Free &amp; Pro Plans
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

      {/* 3-step workflow */}
      <section aria-labelledby="how-it-works-heading" className="mt-16 border-t border-slate-200 pt-12">
        <h2
          id="how-it-works-heading"
          className="text-xl font-semibold tracking-tight text-slate-900"
        >
          How it works
        </h2>
        <div className="mt-6 grid gap-6 md:grid-cols-3">
          <article className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-slate-900">
              01. Upload your course PDFs
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Extract text page-by-page in the browser—even for 40+ page lecture decks.
              Scanned pages are flagged clearly with optional OCR.
            </p>
          </article>

          <article className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
              <BookOpen className="h-4 w-4" aria-hidden="true" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-slate-900">
              02. Ask with clickable page citations
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Click any citation to inspect the exact page from your slides. Uncovered
              questions return “Not found in your uploaded material.”
            </p>
          </article>

          <article className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
              <CheckSquare className="h-4 w-4" aria-hidden="true" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-slate-900">
              03. Drill MCQs &amp; short answers
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Generate page-cited quizzes directly from selected handouts and check your
              written answers against your source notes.
            </p>
          </article>
        </div>
      </section>

      {/* Honest configuration readiness check (only when backend keys are missing) */}
      {health && (!health.supabaseConfigured || !health.geminiConfigured) && (
        <section className="mt-12 rounded-xl border border-amber-200 bg-amber-50/60 p-5 text-sm text-amber-950">
          <p className="font-medium">Setup checklist for this deployment</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-amber-900">
            {!health.supabaseConfigured && (
              <li>
                Set <code className="font-mono">SUPABASE_URL</code>,{' '}
                <code className="font-mono">SUPABASE_ANON_KEY</code>, and{' '}
                <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code> on the server
                and run <code className="font-mono">supabase/migrations/001_initial_schema.sql</code>.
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
    </main>
  );
}
