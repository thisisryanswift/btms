import { useState, useEffect, useCallback, useRef } from 'react';
import { useSessions } from '../hooks/useSession';
import { useSaveAndCloseSession, useSaveSession } from '../hooks/useSessionMutations';
import { useSettings } from '../hooks/useSettings';
import { useApplyTheme } from '../hooks/useApplyTheme';
import { enrichSessionInBackground } from '../services/ai/enrichment';
import type { CaptureScope } from '../services/sessions/capture';
import type { Session } from '../types/session';
import { getErrorMessage } from '../lib/errors';
import { SessionList } from './SessionList';
import { Toast, type ToastMessage, type ToastVariant } from './sidepanel/Toast';

export function SidePanelApp() {
  useApplyTheme();

  const sessionsQuery = useSessions();
  const settingsQuery = useSettings();
  const saveSession = useSaveSession();
  const saveAndCloseSession = useSaveAndCloseSession();

  const [scope, setScope] = useState<CaptureScope>('current');
  const userToggledScopeRef = useRef(false);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastIdRef = useRef(0);

  // Initialize scope from settings.capture.defaultScope until user explicitly toggles it
  useEffect(() => {
    const defaultScope = settingsQuery.data?.capture?.defaultScope;
    if (defaultScope && !userToggledScopeRef.current) {
      setScope(defaultScope);
    }
  }, [settingsQuery.data?.capture?.defaultScope]);

  const showToast = useCallback((message: string, variant: ToastVariant = 'success') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, message, variant });
  }, []);

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const handleSelectScope = (nextScope: CaptureScope) => {
    userToggledScopeRef.current = true;
    setScope(nextScope);
  };

  const triggerBackgroundEnrichment = useCallback((savedSession: Session) => {
    void enrichSessionInBackground(savedSession);
  }, []);

  const handleSave = () => {
    saveSession.mutate(
      {
        scope,
        onSaved: triggerBackgroundEnrichment,
      },
      {
        onSuccess: (session) => {
          showToast(`Saved "${session.name}"`, 'success');
        },
        onError: (error) => {
          showToast(
            getErrorMessage(error, 'Failed to save Session'),
            'error'
          );
        },
      }
    );
  };

  const handleSaveAndClose = () => {
    saveAndCloseSession.mutate(
      {
        scope,
        onSaved: triggerBackgroundEnrichment,
      },
      {
        onSuccess: (session) => {
          showToast(`Saved and closed "${session.name}"`, 'success');
        },
        onError: (error) => {
          showToast(
            getErrorMessage(error, 'Failed to save and close Session'),
            'error'
          );
        },
      }
    );
  };

  const handleOpenManager = () => {
    const managerUrl = chrome.runtime?.getURL?.('options.html#sessions');
    if (managerUrl && chrome.tabs?.create) {
      void chrome.tabs.create({ url: managerUrl });
      return;
    }
    if (chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    }
  };

  const isSaving = saveSession.isPending || saveAndCloseSession.isPending;

  return (
    <div className="w-full h-screen flex flex-col bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100">
      {/* Top Action Bar */}
      <header className="px-3 pt-3 pb-2.5 border-b border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-900 space-y-2.5 flex-shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <svg
              className="w-5 h-5 text-blue-600 dark:text-blue-400 flex-shrink-0"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2zM9 9h6v6H9V9z"
              />
            </svg>
            <h1 className="text-base font-bold tracking-tight text-gray-900 dark:text-gray-100 truncate">
              BTMS
            </h1>
          </div>

          <button
            type="button"
            onClick={handleOpenManager}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-gray-700 dark:text-gray-200 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
          >
            <svg
              className="w-3.5 h-3.5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z"
              />
            </svg>
            <span>Open Manager</span>
          </button>
        </div>

        {/* Scope Toggle */}
        <div
          role="group"
          aria-label="Capture scope"
          className="grid grid-cols-2 p-0.5 rounded-md bg-gray-200/70 dark:bg-gray-800"
        >
          <button
            type="button"
            aria-pressed={scope === 'current'}
            onClick={() => handleSelectScope('current')}
            className={`py-1 px-2 text-xs font-medium rounded transition-colors ${
              scope === 'current'
                ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
            }`}
          >
            Current Window
          </button>
          <button
            type="button"
            aria-pressed={scope === 'all'}
            onClick={() => handleSelectScope('all')}
            className={`py-1 px-2 text-xs font-medium rounded transition-colors ${
              scope === 'all'
                ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
            }`}
          >
            All Windows
          </button>
        </div>

        {/* Primary Save Actions */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="inline-flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-xs font-semibold py-2 px-3 rounded-md transition-colors"
          >
            {saveSession.isPending ? 'Saving...' : 'Save'}
          </button>

          <button
            type="button"
            onClick={handleSaveAndClose}
            disabled={isSaving}
            className="inline-flex items-center justify-center gap-1.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 disabled:opacity-50 text-gray-900 dark:text-gray-100 border border-gray-200 dark:border-gray-700 text-xs font-semibold py-2 px-3 rounded-md transition-colors"
          >
            {saveAndCloseSession.isPending ? 'Saving...' : 'Save & Close'}
          </button>
        </div>

        {/* Ephemeral Toast Feedback */}
        {toast && <Toast toast={toast} onDismiss={dismissToast} />}
      </header>

      {/* Inline Search, Tag Filters, and Session List */}
      <SessionList
        sessions={sessionsQuery.data ?? []}
        isLoading={sessionsQuery.isLoading}
        onNotify={showToast}
      />
    </div>
  );
}
