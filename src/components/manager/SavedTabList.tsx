import type { ReactNode } from 'react';
import { getErrorMessage } from '../../lib/errors';
import { openSavedTab } from '../../services/sessions/restore';
import type { SessionTab, SessionWindow } from '../../types/session';
import { getTabGroupBadgeClass } from './tabGroupColors';
import type { NotifyFn } from './Toast';

interface SavedTabListProps {
  windows: SessionWindow[];
  onNotify: NotifyFn;
  /** Mark pinned tabs and incognito windows */
  showFlags?: boolean;
  /** Buttons shown after "Open" on each tab */
  renderActions?: (tab: SessionTab, windowIndex: number, tabIndex: number) => ReactNode;
}

/** Tabs of a saved Session or Snapshot, grouped by window */
export function SavedTabList({
  windows,
  onNotify,
  showFlags = false,
  renderActions,
}: SavedTabListProps) {
  const handleOpenTab = async (tab: SessionTab, incognito: boolean) => {
    try {
      await openSavedTab(tab.url, incognito);
      const place = incognito ? 'private window' : 'background tab';
      onNotify(`Opened "${tab.title || tab.url}" in a ${place}.`, 'info');
    } catch (error) {
      onNotify(`Failed to open tab: ${getErrorMessage(error)}`, 'error');
    }
  };

  return (
    <div className="space-y-4">
      {windows.map((win, windowIndex) => (
        <div key={windowIndex} className="space-y-1.5">
          {windows.length > 1 && (
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              Window {windowIndex + 1} ({win.tabs.length} tabs)
              {showFlags && win.incognito ? ' • Incognito' : ''}
            </h3>
          )}

          <ul className="divide-y divide-gray-200 rounded-md border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800">
            {win.tabs.map((tab, tabIndex) => {
              const hasGroup =
                typeof tab.groupId === 'number' && tab.groupId !== -1;

              return (
                <li
                  key={`${tabIndex}-${tab.url}`}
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
                        {showFlags && tab.pinned && (
                          <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                            Pinned
                          </span>
                        )}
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

                  <div className="flex flex-shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      aria-label={`Open tab ${tab.title || tab.url}`}
                      onClick={() => handleOpenTab(tab, win.incognito)}
                      className="rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-900/30"
                    >
                      Open
                    </button>
                    {renderActions?.(tab, windowIndex, tabIndex)}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
