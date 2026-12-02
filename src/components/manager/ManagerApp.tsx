import { useCallback, useEffect, useRef, useState } from 'react';
import { useApplyTheme } from '../../hooks/useApplyTheme';
import { useSessions } from '../../hooks/useSession';
import { useSnapshots } from '../../hooks/useSnapshots';
import { ToastContainer, type NotifyFn, type ToastMessage, type ToastType } from './Toast';
import { SessionsTab } from './SessionsTab';
import { SnapshotsTab } from './SnapshotsTab';
import { SettingsTab } from './SettingsTab';

export type ManagerTab = 'sessions' | 'snapshots' | 'settings';

const VALID_TABS: readonly ManagerTab[] = ['sessions', 'snapshots', 'settings'];

function parseTabValue(raw: string | null | undefined): ManagerTab | null {
  if (!raw) return null;
  const normalized = raw.replace(/^#/, '').trim().toLowerCase();
  if ((VALID_TABS as readonly string[]).includes(normalized)) {
    return normalized as ManagerTab;
  }
  return null;
}

export function resolveTabFromLocation(loc: Pick<Location, 'hash' | 'search'> = window.location): ManagerTab {
  const fromHash = parseTabValue(loc.hash);
  if (fromHash) return fromHash;

  const params = new URLSearchParams(loc.search);
  const fromQuery = parseTabValue(params.get('tab'));
  if (fromQuery) return fromQuery;

  return 'sessions';
}

export function ManagerApp() {
  useApplyTheme();

  const [activeTab, setActiveTab] = useState<ManagerTab>(() => resolveTabFromLocation());
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const { data: sessions = [] } = useSessions();
  const { data: snapshots = [] } = useSnapshots();

  useEffect(() => {
    const handleLocationChange = () => {
      setActiveTab(resolveTabFromLocation());
    };

    window.addEventListener('hashchange', handleLocationChange);
    window.addEventListener('popstate', handleLocationChange);
    return () => {
      window.removeEventListener('hashchange', handleLocationChange);
      window.removeEventListener('popstate', handleLocationChange);
    };
  }, []);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify: NotifyFn = useCallback(
    (message: string, type: ToastType = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev, { id, type, message }]);
      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
      toastTimersRef.current.set(id, timer);
    },
    []
  );

  const handleSelectTab = (tab: ManagerTab) => {
    setActiveTab(tab);
    const nextUrl = `${window.location.pathname}#${tab}`;
    window.history.replaceState(null, '', nextUrl);
  };

  const tabs: Array<{ id: ManagerTab; label: string; count?: number }> = [
    { id: 'sessions', label: 'Sessions', count: sessions.length },
    { id: 'snapshots', label: 'Snapshots', count: snapshots.length },
    { id: 'settings', label: 'Settings' },
  ];

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 dark:bg-gray-900 dark:text-gray-100">
      <header className="sticky top-0 z-20 border-b border-gray-200 bg-white/95 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-100">
                BTMS Manager
              </h1>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Organize Sessions, recover Snapshots, and configure preferences
              </p>
            </div>

            <nav role="tablist" aria-label="Manager sections" className="flex items-center gap-1 rounded-lg bg-gray-100 p-1 dark:bg-gray-800">
              {tabs.map((tab) => {
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`tab-${tab.id}`}
                    aria-selected={isSelected}
                    aria-controls={`panel-${tab.id}`}
                    onClick={() => handleSelectTab(tab.id)}
                    className={`flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                      isSelected
                        ? 'bg-white text-blue-600 shadow-sm dark:bg-gray-700 dark:text-blue-400'
                        : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs ${
                          isSelected
                            ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300'
                            : 'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {activeTab === 'sessions' && (
          <section id="panel-sessions" role="tabpanel" aria-labelledby="tab-sessions">
            <SessionsTab onNotify={notify} />
          </section>
        )}
        {activeTab === 'snapshots' && (
          <section id="panel-snapshots" role="tabpanel" aria-labelledby="tab-snapshots">
            <SnapshotsTab onNotify={notify} />
          </section>
        )}
        {activeTab === 'settings' && (
          <section id="panel-settings" role="tabpanel" aria-labelledby="tab-settings">
            <SettingsTab onNotify={notify} />
          </section>
        )}
      </main>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
