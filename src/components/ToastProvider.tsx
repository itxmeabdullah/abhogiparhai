import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { AlertCircle, CheckCircle2, Info, RotateCcw, X } from 'lucide-react';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastInput {
  tone: ToastTone;
  title: string;
  description?: string;
  onRetry?: () => void;
  durationMs?: number;
}

interface ToastItem extends ToastInput {
  id: string;
}

interface ToastContextValue {
  pushToast: (toast: ToastInput) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (input: ToastInput) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const item: ToastItem = { ...input, id };
      setToasts((prev) => [...prev.slice(-3), item]);

      const duration = input.durationMs ?? (input.onRetry ? 9000 : 5000);
      if (duration > 0) {
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((entry) => entry.id !== id));
        }, duration);
      }
    },
    [],
  );

  const value = useMemo(
    () => ({ pushToast, dismissToast }),
    [pushToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2"
      >
        {toasts.map((toast) => {
          const borderClass =
            toast.tone === 'error'
              ? 'border-red-200 bg-white'
              : toast.tone === 'warning'
                ? 'border-amber-200 bg-white'
                : toast.tone === 'success'
                  ? 'border-emerald-200 bg-white'
                  : 'border-slate-200 bg-white';
          const iconColor =
            toast.tone === 'error'
              ? 'text-red-600'
              : toast.tone === 'warning'
                ? 'text-amber-600'
                : toast.tone === 'success'
                  ? 'text-emerald-600'
                  : 'text-slate-600';

          return (
            <div
              key={toast.id}
              role={toast.tone === 'error' ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border p-3.5 shadow-sm transition-all ${borderClass}`}
            >
              <div className={`mt-0.5 shrink-0 ${iconColor}`}>
                {toast.tone === 'success' ? (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                ) : toast.tone === 'info' ? (
                  <Info className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900">{toast.title}</p>
                {toast.description && (
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                    {toast.description}
                  </p>
                )}
                {toast.onRetry && (
                  <button
                    type="button"
                    onClick={() => {
                      dismissToast(toast.id);
                      toast.onRetry?.();
                    }}
                    className="mt-2 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Retry
                  </button>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(toast.id)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider.');
  }
  return ctx;
}
