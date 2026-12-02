export type ToastType = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: string;
  type: ToastType;
  message: string;
}

export type NotifyFn = (message: string, type?: ToastType) => void;

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

const TOAST_STYLES: Record<ToastType, string> = {
  success:
    'bg-green-50 border-green-300 text-green-900 dark:bg-green-900/90 dark:border-green-700 dark:text-green-100',
  error:
    'bg-red-50 border-red-300 text-red-900 dark:bg-red-900/90 dark:border-red-700 dark:text-red-100',
  info: 'bg-blue-50 border-blue-300 text-blue-900 dark:bg-blue-900/90 dark:border-blue-700 dark:text-blue-100',
};

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md w-full pointer-events-none"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.type === 'error' ? 'alert' : 'status'}
          className={`pointer-events-auto flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm shadow-lg ${TOAST_STYLES[toast.type]}`}
        >
          <span className="flex-1 break-words">{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="text-current opacity-70 hover:opacity-100 focus:outline-none"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
