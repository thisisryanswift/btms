import { useEffect } from 'react';

export type ToastVariant = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: number;
  message: string;
  variant: ToastVariant;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
  durationMs?: number;
}

export function Toast({ toast, onDismiss, durationMs }: ToastProps) {
  useEffect(() => {
    if (!toast) return;

    const timeout = durationMs ?? (toast.variant === 'error' ? 5000 : 3500);
    const timer = window.setTimeout(() => {
      onDismiss();
    }, timeout);

    return () => {
      window.clearTimeout(timer);
    };
  }, [toast, onDismiss, durationMs]);

  if (!toast) return null;

  const variantClasses =
    toast.variant === 'error'
      ? 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
      : toast.variant === 'info'
        ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
        : 'bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800';

  return (
    <div
      role={toast.variant === 'error' ? 'alert' : 'status'}
      aria-live={toast.variant === 'error' ? 'assertive' : 'polite'}
      className={`flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-md border ${variantClasses}`}
    >
      <span className="truncate">{toast.message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="flex-shrink-0 opacity-70 hover:opacity-100 transition-opacity p-0.5 rounded"
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}
