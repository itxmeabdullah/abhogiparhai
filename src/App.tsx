import { useCallback, useEffect, useState } from 'react';
import { AuthGateLanding } from './components/AuthGateLanding';
import { FoundationsWorkspace } from './components/FoundationsWorkspace';
import { ProtectedRoute } from './components/ProtectedRoute';
import { ToastProvider } from './components/ToastProvider';
import { TopNav } from './components/TopNav';
import { useAuth } from './hooks/useAuth';
import { apiFetch } from './lib/apiClient';
import type { AppView, HealthResponse, UsageSummary } from './types/domain';

function viewFromPathname(pathname: string): AppView {
  if (pathname.startsWith('/workspace')) return 'workspace';
  if (pathname.startsWith('/pricing')) return 'pricing';
  if (pathname.startsWith('/admin')) return 'admin';
  return 'landing';
}

function pathnameForView(view: AppView): string {
  switch (view) {
    case 'workspace':
      return '/workspace';
    case 'pricing':
      return '/pricing';
    case 'admin':
      return '/admin';
    default:
      return '/';
  }
}

function AppContent() {
  const auth = useAuth();
  const [currentView, setCurrentView] = useState<AppView>(() =>
    viewFromPathname(window.location.pathname),
  );
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);

  const navigate = useCallback((view: AppView) => {
    const nextPath = pathnameForView(view);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setCurrentView(view);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setCurrentView(viewFromPathname(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    apiFetch<HealthResponse>('/api/health', { requireAuth: false })
      .then((res) => setHealth(res))
      .catch(() => {
        setHealth(null);
      });
  }, []);

  useEffect(() => {
    if (!auth.user) {
      setUsage(null);
      setIsAdmin(false);
      return;
    }

    apiFetch<{
      user: { id: string; email: string };
      isAdmin: boolean;
      usage: UsageSummary;
    }>('/api/me')
      .then((res) => {
        setUsage(res.usage);
        setIsAdmin(res.isAdmin);
      })
      .catch(() => {
        setUsage(null);
        setIsAdmin(false);
      });
  }, [auth.user]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <TopNav
        currentView={currentView}
        onNavigate={navigate}
        auth={auth}
        isAdmin={isAdmin}
      />

      {currentView === 'landing' && (
        <AuthGateLanding auth={auth} health={health} onNavigate={navigate} />
      )}

      {currentView === 'workspace' && (
        <ProtectedRoute auth={auth}>
          {auth.user && (
            <FoundationsWorkspace
              userEmail={auth.user.email}
              usage={usage}
              health={health}
            />
          )}
        </ProtectedRoute>
      )}

      {currentView === 'pricing' && (
        <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            Simple, honest plans
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Free accounts include 5 grounded questions per day. Manual JazzCash,
            Easypaisa, and bank transfer submission flow will be wired in Batch 4.
          </p>
        </main>
      )}

      {currentView === 'admin' && (
        <ProtectedRoute auth={auth}>
          <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Admin Payment Approvals
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              {isAdmin
                ? 'Admin access verified via ADMIN_EMAILS. Receipt inspection and approval controls will be added in Batch 4.'
                : 'Your account is not listed in ADMIN_EMAILS on the server.'}
            </p>
          </main>
        </ProtectedRoute>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppContent />
    </ToastProvider>
  );
}
