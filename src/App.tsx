import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { AuthGateLanding } from './components/AuthGateLanding';
import { ProtectedRoute } from './components/ProtectedRoute';
import { ToastProvider, useToast } from './components/ToastProvider';
import { TopNav } from './components/TopNav';
import { useAuth } from './hooks/useAuth';
import { apiFetch } from './lib/apiClient';
import type { AppView, HealthResponse, UsageSummary } from './types/domain';

const LazyWorkspace = lazy(() =>
  import('./components/FoundationsWorkspace').then((m) => ({
    default: m.FoundationsWorkspace,
  })),
);

const LazyPricingPage = lazy(() =>
  import('./components/PricingPage').then((m) => ({
    default: m.PricingPage,
  })),
);

const LazyAdminPage = lazy(() =>
  import('./components/AdminPage').then((m) => ({
    default: m.AdminPage,
  })),
);

function WorkspaceSkeleton() {
  return (
    <main
      aria-busy="true"
      aria-label="Loading study workspace"
      className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[272px_1fr]"
    >
      <div className="hidden h-72 animate-pulse rounded-xl border border-slate-200 bg-white lg:block" />
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="h-7 w-48 animate-pulse rounded bg-slate-100" />
        <div className="h-4 w-64 animate-pulse rounded bg-slate-100" />
        <div className="h-40 animate-pulse rounded-xl bg-slate-100" />
      </div>
    </main>
  );
}

function PageSkeleton() {
  return (
    <main
      aria-busy="true"
      aria-label="Loading page"
      className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:px-6"
    >
      <div className="h-8 w-56 animate-pulse rounded bg-slate-200/70" />
      <div className="grid gap-6 md:grid-cols-2">
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
      </div>
    </main>
  );
}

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
  const { pushToast } = useToast();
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

  const checkHealth = useCallback(() => {
    apiFetch<HealthResponse>('/api/health', { requireAuth: false })
      .then((res) => setHealth(res))
      .catch(() => {
        setHealth(null);
      });
  }, []);

  useEffect(() => {
    checkHealth();
  }, [checkHealth]);

  const refreshProfile = useCallback(() => {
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

  useEffect(() => {
    refreshProfile();
  }, [refreshProfile]);

  useEffect(() => {
    const handleOffline = () => {
      pushToast({
        tone: 'warning',
        title: 'You appear to be offline',
        description: 'Reconnect to upload PDFs, ask questions, or check quizzes.',
        onRetry: () => {
          checkHealth();
          refreshProfile();
        },
      });
    };

    const handleOnline = () => {
      pushToast({
        tone: 'success',
        title: 'Connection restored',
        description: 'You are back online.',
      });
      checkHealth();
      refreshProfile();
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [pushToast, checkHealth, refreshProfile]);

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F8FAFC] text-[#0F172A]">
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
            <Suspense fallback={<WorkspaceSkeleton />}>
              <LazyWorkspace
                userEmail={auth.user.email}
                usage={usage}
                health={health}
                onUsageChange={setUsage}
                onNavigatePricing={() => navigate('pricing')}
              />
            </Suspense>
          )}
        </ProtectedRoute>
      )}

      {currentView === 'pricing' && (
        <Suspense fallback={<PageSkeleton />}>
          <LazyPricingPage
            auth={auth}
            usage={usage}
            onUsageChange={setUsage}
          />
        </Suspense>
      )}

      {currentView === 'admin' && (
        <ProtectedRoute auth={auth}>
          <Suspense fallback={<PageSkeleton />}>
            <LazyAdminPage
              isAdmin={isAdmin}
              onApprovedRefresh={refreshProfile}
            />
          </Suspense>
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
