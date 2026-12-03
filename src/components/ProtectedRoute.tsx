import type { ReactNode } from 'react';
import { Lock, LogIn } from 'lucide-react';
import type { UseAuthResult } from '../hooks/useAuth';

interface ProtectedRouteProps {
  auth: UseAuthResult;
  children: ReactNode;
}

export function ProtectedRoute({ auth, children }: ProtectedRouteProps) {
  if (auth.loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6" aria-busy="true">
        <div className="space-y-4">
          <div className="h-7 w-56 animate-pulse rounded-lg bg-slate-200" />
          <div className="h-4 w-96 max-w-full animate-pulse rounded bg-slate-200" />
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            <div className="h-44 animate-pulse rounded-xl border border-slate-200 bg-white" />
            <div className="h-44 animate-pulse rounded-xl border border-slate-200 bg-white md:col-span-2" />
          </div>
        </div>
      </div>
    );
  }

  if (!auth.isConfigured) {
    return (
      <section className="mx-auto max-w-2xl px-4 py-14 sm:px-6">
        <div className="rounded-xl border border-amber-200 bg-white p-6">
          <p className="text-xs font-medium text-amber-700">Configuration required</p>
          <h1 className="mt-1 text-xl font-semibold text-slate-900">
            Connect your Supabase project to sign in
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Ab Hogi Parhai authenticates every workspace request with a real Supabase
            JWT and Row-Level Security. Add{' '}
            <code className="font-mono text-xs text-slate-800">VITE_SUPABASE_URL</code>{' '}
            and{' '}
            <code className="font-mono text-xs text-slate-800">
              VITE_SUPABASE_ANON_KEY
            </code>{' '}
            in your environment (plus server variables in{' '}
            <code className="font-mono text-xs text-slate-800">.env.example</code>) and
            apply{' '}
            <code className="font-mono text-xs text-slate-800">
              supabase/migrations/001_initial_schema.sql
            </code>
            .
          </p>
        </div>
      </section>
    );
  }

  if (!auth.user) {
    return (
      <section className="mx-auto max-w-md px-4 py-16 sm:px-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-xl font-semibold text-slate-900">
            Sign in to open your study workspace
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Your courses, PDFs, and daily question quota are private to your account
            through Supabase Auth and Row-Level Security.
          </p>
          {auth.authError && (
            <p role="alert" className="mt-3 text-xs font-medium text-red-600">
              {auth.authError}
            </p>
          )}
          <button
            type="button"
            disabled={auth.signingIn}
            onClick={() => void auth.signInWithGoogle()}
            className="mt-6 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            {auth.signingIn ? 'Redirecting to Google...' : 'Continue with Google'}
          </button>
        </div>
      </section>
    );
  }

  return <>{children}</>;
}
