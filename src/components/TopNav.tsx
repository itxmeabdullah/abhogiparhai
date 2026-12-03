import { LogIn, LogOut } from 'lucide-react';
import type { UseAuthResult } from '../hooks/useAuth';
import type { AppView } from '../types/domain';

interface TopNavProps {
  currentView: AppView;
  onNavigate: (view: AppView) => void;
  auth: UseAuthResult;
  isAdmin: boolean;
}

export function TopNav({ currentView, onNavigate, auth, isAdmin }: TopNavProps) {
  const linkClass = (active: boolean) =>
    `whitespace-nowrap shrink-0 text-sm font-medium transition-colors py-1 border-b-2 ${
      active
        ? 'border-emerald-600 text-slate-900'
        : 'border-transparent text-slate-600 hover:text-slate-900'
    }`;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:gap-8 sm:px-6">
        {/* Zone 1: Single-line brand wordmark */}
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onNavigate(auth.user ? 'workspace' : 'landing');
          }}
          className="shrink-0 whitespace-nowrap font-['Plus_Jakarta_Sans'] text-base font-bold tracking-tight text-slate-900 sm:text-lg"
        >
          Ab Hogi Parhai
        </a>

        {/* Zone 2: Concise single-line navigation links */}
        <nav aria-label="Primary navigation" className="flex items-center gap-5 overflow-x-auto">
          <a
            href="/workspace"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('workspace');
            }}
            className={linkClass(currentView === 'workspace')}
          >
            Workspace
          </a>
          <a
            href="/pricing"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('pricing');
            }}
            className={linkClass(currentView === 'pricing')}
          >
            Pricing
          </a>
          {isAdmin && (
            <a
              href="/admin"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('admin');
              }}
              className={linkClass(currentView === 'admin')}
            >
              Admin
            </a>
          )}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex shrink-0 items-center">
          {auth.user ? (
            <button
              type="button"
              onClick={() => void auth.signOut()}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign out
            </button>
          ) : (
            <button
              type="button"
              disabled={auth.signingIn}
              onClick={() => void auth.signInWithGoogle()}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              {auth.signingIn ? 'Signing in...' : 'Sign in with Google'}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
