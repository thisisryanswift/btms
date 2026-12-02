import { useMemo, useState } from 'react';
import {
  useClearSnapshots,
  useDeleteSnapshot,
  usePromoteSnapshotToSession,
  useRestoreSnapshot,
  useSnapshots,
} from '../../hooks/useSnapshots';
import { ConfirmDialog } from '../ConfirmDialog';
import { SessionItemSkeleton } from '../Skeleton';
import { formatSmartDate } from '../../lib/datetime';
import type { Snapshot, SnapshotTrigger } from '../../types/session';
import { getTabGroupBadgeClass } from './tabGroupColors';
import type { NotifyFn } from './Toast';

interface SnapshotsTabProps {
  onNotify: NotifyFn;
}

const TRIGGER_META: Record<SnapshotTrigger, { label: string; badgeClass: string }> = {
  window_close: {
    label: 'Window Closed',
    badgeClass:
      'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/50 dark:text-amber-200 dark:border-amber-800',
  },
  startup: {
    label: 'Browser Startup',
    badgeClass:
      'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-900/50 dark:text-purple-200 dark:border-purple-800',
  },
  periodic: {
    label: 'Periodic',
    badgeClass:
      'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/50 dark:text-blue-200 dark:border-blue-800',
  },
};

export function SnapshotsTab({ onNotify }: SnapshotsTabProps) {
  const { data: snapshots = [], isLoading } = useSnapshots();
  const restoreSnapshotMutation = useRestoreSnapshot();
  const promoteSnapshotMutation = usePromoteSnapshotToSession();
  const deleteSnapshotMutation = useDeleteSnapshot();
  const clearSnapshotsMutation = useClearSnapshots();

  const [triggerFilter, setTriggerFilter] = useState<'all' | SnapshotTrigger>('all');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [confirmState, setConfirmState] = useState<
    { mode: 'single'; snapshot: Snapshot } | { mode: 'clear' } | null
  >(null);

  const sortedSnapshots = useMemo(() => {
    const filtered =
      triggerFilter === 'all'
        ? snapshots
        : snapshots.filter((snap) => snap.trigger === triggerFilter);
    return [...filtered].sort((a, b) => b.createdAt - a.createdAt);
  }, [snapshots, triggerFilter]);

  const handleToggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleRestore = async (snapshot: Snapshot) => {
    try {
      await restoreSnapshotMutation.mutateAsync(snapshot.id);
      onNotify(
        `Restored Snapshot (${snapshot.tabCount} tab${snapshot.tabCount === 1 ? '' : 's'}).`,
        'success'
      );
    } catch (error) {
      onNotify(
        `Failed to restore Snapshot: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    }
  };

  const handlePromote = async (snapshot: Snapshot) => {
    try {
      const session = await promoteSnapshotMutation.mutateAsync(snapshot.id);
      onNotify(`Promoted to Session "${session.name}".`, 'success');
    } catch (error) {
      onNotify(
        `Failed to promote Snapshot: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmState) return;

    try {
      if (confirmState.mode === 'single') {
        await deleteSnapshotMutation.mutateAsync(confirmState.snapshot.id);
        onNotify('Deleted recovery Snapshot.', 'success');
      } else {
        await clearSnapshotsMutation.mutateAsync();
        onNotify('Cleared all recovery Snapshots.', 'success');
      }
    } catch (error) {
      onNotify(
        `Failed to remove Snapshot: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    } finally {
      setConfirmState(null);
    }
  };

  const handleOpenSingleTab = async (url: string, title: string) => {
    try {
      await chrome.tabs.create({ url, active: false });
      onNotify(`Opened "${title}" in a background tab.`, 'info');
    } catch (error) {
      onNotify(
        `Failed to open tab: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    }
  };

  if (isLoading) {
    return (
      <div className="rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
        <SessionItemSkeleton />
        <SessionItemSkeleton />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header / Filter Bar */}
      <div className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">
            Recovery Snapshots
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Automatic captures from closed windows, browser startups, and periodic intervals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md bg-gray-100 p-0.5 text-xs dark:bg-gray-900">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'window_close', label: 'Window Closed' },
                { id: 'startup', label: 'Browser Startup' },
                { id: 'periodic', label: 'Periodic' },
              ] as const
            ).map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setTriggerFilter(option.id)}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  triggerFilter === option.id
                    ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-gray-100'
                    : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-200'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={snapshots.length === 0 || clearSnapshotsMutation.isPending}
            onClick={() => setConfirmState({ mode: 'clear' })}
            className="rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/50 dark:bg-gray-800 dark:text-red-400 dark:hover:bg-red-900/30"
          >
            Clear Snapshots
          </button>
        </div>
      </div>

      {/* Snapshot List */}
      {sortedSnapshots.length === 0 ? (
        <div className="rounded-lg border border-dashed border-gray-300 bg-white p-12 text-center dark:border-gray-700 dark:bg-gray-800">
          <p className="text-base font-medium text-gray-900 dark:text-gray-100">
            {snapshots.length === 0
              ? 'No recovery Snapshots yet'
              : 'No Snapshots match this filter'}
          </p>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {snapshots.length === 0
              ? 'Automatic Snapshots are recorded when you close a window, restart the browser, or on your configured interval.'
              : 'Select "All" to view all available recovery Snapshots.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {sortedSnapshots.map((snapshot) => {
            const trigger = TRIGGER_META[snapshot.trigger];
            const isExpanded = expandedIds.has(snapshot.id);

            return (
              <article
                key={snapshot.id}
                className="rounded-lg border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${trigger.badgeClass}`}
                      >
                        {trigger.label}
                      </span>
                      <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
                        {formatSmartDate(snapshot.createdAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                      <span>
                        {snapshot.windowCount} window{snapshot.windowCount === 1 ? '' : 's'}
                      </span>
                      <span>
                        {snapshot.tabCount} tab{snapshot.tabCount === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleRestore(snapshot)}
                      disabled={restoreSnapshotMutation.isPending}
                      className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePromote(snapshot)}
                      disabled={promoteSnapshotMutation.isPending}
                      className="rounded-md border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-900/40 dark:text-blue-300 dark:hover:bg-blue-900/60"
                    >
                      Promote to Session
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleExpand(snapshot.id)}
                      aria-expanded={isExpanded}
                      className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                    >
                      {isExpanded ? 'Hide Tabs' : `Show Tabs (${snapshot.tabCount})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmState({ mode: 'single', snapshot })}
                      className="rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:bg-gray-800 dark:text-red-400 dark:hover:bg-red-900/30"
                    >
                      Delete
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-gray-100 bg-gray-50/70 px-4 py-3 dark:border-gray-700 dark:bg-gray-900/40 sm:px-5">
                    <div className="space-y-4">
                      {snapshot.windows.map((win, windowIndex) => (
                        <div key={`${snapshot.id}-win-${windowIndex}`} className="space-y-1.5">
                          {snapshot.windows.length > 1 && (
                            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                              Window {windowIndex + 1} ({win.tabs.length} tabs)
                            </h3>
                          )}
                          <ul className="divide-y divide-gray-200 rounded-md border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800">
                            {win.tabs.map((tab, tabIndex) => {
                              const hasGroup =
                                typeof tab.groupId === 'number' && tab.groupId !== -1;

                              return (
                                <li
                                  key={`${snapshot.id}-${windowIndex}-${tabIndex}-${tab.url}`}
                                  className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                                >
                                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                    {tab.favicon ? (
                                      <img
                                        src={tab.favicon}
                                        alt=""
                                        className="h-4 w-4 flex-shrink-0 rounded-sm"
                                      />
                                    ) : (
                                      <span
                                        aria-hidden="true"
                                        className="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-sm bg-gray-200 text-[10px] text-gray-500 dark:bg-gray-700 dark:text-gray-400"
                                      >
                                        •
                                      </span>
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="truncate font-medium text-gray-900 dark:text-gray-100">
                                          {tab.title || tab.url}
                                        </span>
                                        {hasGroup && (
                                          <span
                                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${getTabGroupBadgeClass(tab.groupColor)}`}
                                          >
                                            {tab.groupTitle || 'Tab Group'}
                                          </span>
                                        )}
                                      </div>
                                      <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                                        {tab.url}
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    aria-label={`Open tab ${tab.title || tab.url}`}
                                    onClick={() =>
                                      handleOpenSingleTab(tab.url, tab.title || tab.url)
                                    }
                                    className="rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-900/30"
                                  >
                                    Open
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmState !== null}
        onClose={() => setConfirmState(null)}
        onConfirm={handleConfirmAction}
        title={confirmState?.mode === 'clear' ? 'Clear All Snapshots' : 'Delete Snapshot'}
        message={
          confirmState?.mode === 'clear'
            ? 'Are you sure you want to delete all automatic recovery Snapshots? Saved Sessions will not be affected.'
            : 'Are you sure you want to delete this recovery Snapshot? This action cannot be undone.'
        }
        confirmLabel={confirmState?.mode === 'clear' ? 'Confirm Clear' : 'Confirm Delete'}
        variant="danger"
      />
    </div>
  );
}
