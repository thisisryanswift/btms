import React, { useMemo, useState } from 'react';
import {
  useDeleteSession,
  useRemoveTabFromSession,
  useRestoreSession,
  useSessions,
  useUpdateSession,
} from '../../hooks/useSession';
import { useSessionEnrichment } from '../../hooks/useAI';
import {
  useExportSessions,
  useExportSingleSession,
  useImportSessions,
} from '../../hooks/useImportExport';
import { SearchBar } from '../SearchBar';
import { FilterControls } from '../FilterControls';
import { ConfirmDialog } from '../ConfirmDialog';
import { SessionItemSkeleton } from '../Skeleton';
import { formatSmartDate } from '../../lib/datetime';
import type { Session, SessionTab } from '../../types/session';
import { Spinner } from './Spinner';
import { getTabGroupBadgeClass } from './tabGroupColors';
import type { NotifyFn } from './Toast';

type SortOption = 'newest' | 'oldest' | 'name' | 'tabs';

interface SessionsTabProps {
  onNotify: NotifyFn;
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

export function SessionsTab({ onNotify }: SessionsTabProps) {
  const { data: sessions = [], isLoading } = useSessions();
  const restoreSessionMutation = useRestoreSession();
  const deleteSessionMutation = useDeleteSession();
  const updateSessionMutation = useUpdateSession();
  const removeTabMutation = useRemoveTabFromSession();
  const exportSessionsMutation = useExportSessions();
  const exportSingleSessionMutation = useExportSingleSession();
  const importSessionsMutation = useImportSessions();
  const { isSessionEnriching } = useSessionEnrichment();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  // Inline edit state
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [editTags, setEditTags] = useState('');

  // Confirm dialog state
  const [deleteTarget, setDeleteTarget] = useState<
    { mode: 'single'; session: Session } | { mode: 'bulk'; ids: string[] } | null
  >(null);

  const availableTags = useMemo(() => {
    const tags = new Set<string>();
    for (const session of sessions) {
      for (const tag of session.tags) {
        tags.add(tag);
      }
    }
    return Array.from(tags).sort((a, b) => a.localeCompare(b));
  }, [sessions]);

  // A tag that no longer exists has no button to deselect it, so it must not keep filtering
  const activeTags = useMemo(
    () => selectedTags.filter((tag) => availableTags.includes(tag)),
    [selectedTags, availableTags]
  );

  const filteredSessions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const filtered = sessions.filter((session) => {
      if (activeTags.length > 0 && !activeTags.every((t) => session.tags.includes(t))) {
        return false;
      }

      if (!query) return true;

      if (session.name.toLowerCase().includes(query)) return true;
      if (session.summary?.toLowerCase().includes(query)) return true;
      if (session.tags.some((t) => t.toLowerCase().includes(query))) return true;

      return session.windows.some((win) =>
        win.tabs.some(
          (tab) =>
            tab.title.toLowerCase().includes(query) || tab.url.toLowerCase().includes(query)
        )
      );
    });

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'oldest':
          return a.createdAt - b.createdAt;
        case 'name':
          return a.name.localeCompare(b.name);
        case 'tabs':
          return b.tabCount - a.tabCount;
        case 'newest':
        default:
          return b.createdAt - a.createdAt;
      }
    });
  }, [sessions, searchQuery, activeTags, sortBy]);

  const handleToggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const allVisibleSelected =
    filteredSessions.length > 0 && filteredSessions.every((s) => selectedIds.has(s.id));

  const handleToggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredSessions.map((s) => s.id)));
    }
  };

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

  const handleStartEdit = (session: Session) => {
    setEditingSessionId(session.id);
    setEditName(session.name);
    setEditSummary(session.summary ?? '');
    setEditTags(session.tags.join(', '));
  };

  const handleCancelEdit = () => {
    setEditingSessionId(null);
  };

  const handleSaveEdit = async (sessionId: string) => {
    const trimmedName = editName.trim();
    if (!trimmedName) {
      onNotify('Session name cannot be empty.', 'error');
      return;
    }

    const parsedTags = editTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    try {
      await updateSessionMutation.mutateAsync({
        id: sessionId,
        updates: {
          name: trimmedName,
          summary: editSummary.trim() || undefined,
          tags: parsedTags,
        },
      });
      setEditingSessionId(null);
      onNotify(`Updated Session "${trimmedName}".`, 'success');
    } catch (error) {
      onNotify(
        `Failed to update Session: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    }
  };

  const handleRestore = async (session: Session) => {
    try {
      await restoreSessionMutation.mutateAsync(session.id);
      onNotify(`Restored "${session.name}" (${session.tabCount} tabs).`, 'success');
    } catch (error) {
      onNotify(
        `Failed to restore "${session.name}": ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    }
  };

  const handleExportAll = async () => {
    try {
      await exportSessionsMutation.mutateAsync();
      onNotify(`Exported ${sessions.length} Session${sessions.length === 1 ? '' : 's'} to JSON.`, 'success');
    } catch (error) {
      onNotify(
        `Failed to export Sessions: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    }
  };

  const handleExportSingle = async (session: Session) => {
    try {
      await exportSingleSessionMutation.mutateAsync({
        sessionId: session.id,
        sessionName: session.name,
      });
      onNotify(`Exported "${session.name}" to JSON.`, 'success');
    } catch (error) {
      onNotify(
        `Failed to export "${session.name}": ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    }
  };

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    try {
      const jsonString = await readFileAsText(file);
      const result = await importSessionsMutation.mutateAsync(jsonString);
      const summaryParts = [
        `${result.imported} Session${result.imported === 1 ? '' : 's'} imported`,
      ];
      if (result.duplicates > 0) {
        summaryParts.push(`${result.duplicates} duplicate${result.duplicates === 1 ? '' : 's'} skipped`);
      }
      if (result.errors.length > 0) {
        summaryParts.push(`${result.errors.length} warning${result.errors.length === 1 ? '' : 's'}`);
      }
      onNotify(`Import completed: ${summaryParts.join(', ')}.`, 'success');
    } catch (error) {
      onNotify(
        `Import failed: ${error instanceof Error ? error.message : 'Invalid JSON file'}`,
        'error'
      );
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;

    try {
      if (deleteTarget.mode === 'single') {
        await deleteSessionMutation.mutateAsync(deleteTarget.session.id);
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(deleteTarget.session.id);
          return next;
        });
        onNotify(`Deleted Session "${deleteTarget.session.name}".`, 'success');
      } else {
        for (const id of deleteTarget.ids) {
          await deleteSessionMutation.mutateAsync(id);
        }
        setSelectedIds(new Set());
        onNotify(
          `Deleted ${deleteTarget.ids.length} Session${deleteTarget.ids.length === 1 ? '' : 's'}.`,
          'success'
        );
      }
    } catch (error) {
      onNotify(
        `Delete failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    } finally {
      setDeleteTarget(null);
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

  const handleRemoveTab = async (
    sessionId: string,
    windowIndex: number,
    tabIndex: number,
    tab: SessionTab
  ) => {
    try {
      await removeTabMutation.mutateAsync({ sessionId, windowIndex, tabIndex, shownTab: tab });
      onNotify(`Removed tab "${tab.title || tab.url}" from Session.`, 'success');
    } catch (error) {
      onNotify(
        `Failed to remove tab: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    }
  };

  if (isLoading) {
    return (
      <div className="rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
        <SessionItemSkeleton />
        <SessionItemSkeleton />
        <SessionItemSkeleton />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800 space-y-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex-1 max-w-xl">
            <SearchBar
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search Sessions by name, summary, tag, or tab URL..."
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="sessions-sort">
              Sort Sessions
            </label>
            <select
              id="sessions-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="name">Name (A–Z)</option>
              <option value="tabs">Most tabs</option>
            </select>

            <button
              type="button"
              onClick={handleExportAll}
              disabled={sessions.length === 0 || exportSessionsMutation.isPending}
              className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
            >
              {exportSessionsMutation.isPending ? 'Exporting...' : 'Export All'}
            </button>

            <label className="inline-flex cursor-pointer items-center rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 focus-within:ring-2 focus-within:ring-blue-500 focus-within:ring-offset-2 dark:focus-within:ring-offset-gray-800">
              <span>{importSessionsMutation.isPending ? 'Importing...' : 'Import JSON'}</span>
              <input
                type="file"
                accept=".json"
                aria-label="Import JSON"
                className="sr-only"
                onChange={handleImportFile}
                disabled={importSessionsMutation.isPending}
              />
            </label>
          </div>
        </div>

        <FilterControls
          selectedTags={selectedTags}
          availableTags={availableTags}
          onToggleTag={handleToggleTag}
        />

        {/* Bulk actions bar */}
        {filteredSessions.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3 text-sm dark:border-gray-700">
            <label className="inline-flex items-center gap-2 text-gray-600 dark:text-gray-300 cursor-pointer">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={handleToggleSelectAll}
                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                {selectedIds.size > 0
                  ? `${selectedIds.size} selected`
                  : `Select all (${filteredSessions.length})`}
              </span>
            </label>

            {selectedIds.size > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
                >
                  Clear selection
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDeleteTarget({ mode: 'bulk', ids: Array.from(selectedIds) })
                  }
                  className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500"
                >
                  Delete Selected ({selectedIds.size})
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Session List */}
      {filteredSessions.length === 0 ? (
        <div className="rounded-lg border border-dashed border-gray-300 bg-white p-12 text-center dark:border-gray-700 dark:bg-gray-800">
          <p className="text-base font-medium text-gray-900 dark:text-gray-100">
            {sessions.length === 0 ? 'No saved Sessions yet' : 'No Sessions match your filters'}
          </p>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {sessions.length === 0
              ? 'Save your current tabs from the Side Panel or import a JSON export to get started.'
              : 'Try adjusting your search query or clearing active tag filters.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredSessions.map((session) => {
            const isExpanded = expandedIds.has(session.id);
            const isSelected = selectedIds.has(session.id);
            const isEditing = editingSessionId === session.id;
            const enriching = isSessionEnriching(session.id);

            return (
              <article
                key={session.id}
                className={`rounded-lg border bg-white shadow-sm transition-colors dark:bg-gray-800 ${
                  isSelected
                    ? 'border-blue-500 ring-1 ring-blue-500 dark:border-blue-400'
                    : 'border-gray-200 dark:border-gray-700'
                }`}
              >
                <div className="p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      aria-label={`Select ${session.name}`}
                      checked={isSelected}
                      onChange={() => handleToggleSelect(session.id)}
                      className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />

                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <div className="space-y-3">
                          <div>
                            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                              Name
                            </label>
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              className="w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-900"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                              Summary
                            </label>
                            <textarea
                              rows={2}
                              value={editSummary}
                              onChange={(e) => setEditSummary(e.target.value)}
                              className="w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-900"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                              Tags (comma-separated)
                            </label>
                            <input
                              type="text"
                              value={editTags}
                              onChange={(e) => setEditTags(e.target.value)}
                              className="w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-900"
                            />
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(session.id)}
                              disabled={updateSessionMutation.isPending}
                              className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                              Save Changes
                            </button>
                            <button
                              type="button"
                              onClick={handleCancelEdit}
                              className="rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <h2 className="truncate text-base font-semibold text-gray-900 dark:text-gray-100">
                                  {session.name}
                                </h2>
                                {enriching && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
                                    <Spinner size="sm" label="Enriching with AI" />
                                    Enriching…
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
                                <span>{formatSmartDate(session.createdAt)}</span>
                                <span>
                                  {session.windowCount} window{session.windowCount === 1 ? '' : 's'}
                                </span>
                                <span>
                                  {session.tabCount} tab{session.tabCount === 1 ? '' : 's'}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleRestore(session)}
                                disabled={restoreSessionMutation.isPending}
                                className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                              >
                                Restore
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleExpand(session.id)}
                                aria-expanded={isExpanded}
                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                              >
                                {isExpanded ? 'Hide Tabs' : `Show Tabs (${session.tabCount})`}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStartEdit(session)}
                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleExportSingle(session)}
                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                              >
                                Export
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget({ mode: 'single', session })}
                                className="rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:bg-gray-800 dark:text-red-400 dark:hover:bg-red-900/30"
                              >
                                Delete
                              </button>
                            </div>
                          </div>

                          {session.summary && (
                            <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
                              {session.summary}
                            </p>
                          )}

                          {session.tags.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap gap-1.5">
                              {session.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="inline-flex items-center rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700 dark:bg-gray-700 dark:text-gray-300"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Expanded per-tab view & editing */}
                {isExpanded && (
                  <div className="border-t border-gray-100 bg-gray-50/70 px-4 py-3 dark:border-gray-700 dark:bg-gray-900/40 sm:px-5">
                    {session.windows.length === 0 ? (
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        This Session has no tabs remaining.
                      </p>
                    ) : (
                      <div className="space-y-4">
                        {session.windows.map((win, windowIndex) => (
                          <div key={`${session.id}-win-${windowIndex}`} className="space-y-1.5">
                            {session.windows.length > 1 && (
                              <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                                Window {windowIndex + 1} ({win.tabs.length} tabs)
                                {win.incognito ? ' • Incognito' : ''}
                              </h3>
                            )}

                            <ul className="divide-y divide-gray-200 rounded-md border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800">
                              {win.tabs.map((tab, tabIndex) => {
                                const hasGroup =
                                  typeof tab.groupId === 'number' && tab.groupId !== -1;

                                return (
                                  <li
                                    key={`${session.id}-${windowIndex}-${tabIndex}-${tab.url}`}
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
                                          {tab.pinned && (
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
                                        onClick={() => handleOpenSingleTab(tab.url, tab.title || tab.url)}
                                        className="rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-900/30"
                                      >
                                        Open
                                      </button>
                                      <button
                                        type="button"
                                        aria-label={`Remove tab ${tab.title || tab.url}`}
                                        disabled={removeTabMutation.isPending}
                                        onClick={() =>
                                          handleRemoveTab(
                                            session.id,
                                            windowIndex,
                                            tabIndex,
                                            tab
                                          )
                                        }
                                        className="rounded px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-900/30"
                                      >
                                        Remove
                                      </button>
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title={
          deleteTarget?.mode === 'bulk'
            ? `Delete ${deleteTarget.ids.length} Sessions`
            : 'Delete Session'
        }
        message={
          deleteTarget?.mode === 'bulk'
            ? `Are you sure you want to permanently delete ${deleteTarget.ids.length} selected Sessions? This action cannot be undone.`
            : `Are you sure you want to permanently delete "${deleteTarget?.session.name ?? ''}"? This action cannot be undone.`
        }
        confirmLabel="Confirm Delete"
        variant="danger"
      />
    </div>
  );
}
