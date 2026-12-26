import { useState, useCallback } from 'react';
import type { Session } from '../types/session';
import {
  useAddCurrentTabToSession,
  useDeleteSession,
  useRestoreSession,
  useUpdateSession,
  useUpdateSessionWithCurrentWindow,
} from '../hooks/useSessionMutations';
import { useSessionEnrichment } from '../hooks/useAI';
import { useSessionFilters } from '../hooks/useSessionFilters';
import { downloadJson, generateExportFilename } from '../lib/download';
import { getErrorMessage } from '../lib/errors';
import { serializeSessions } from '../services/ImportExportService';
import type { RestoreTarget } from '../services/sessions/restore';
import { SearchBar } from './SearchBar';
import { FilterControls } from './FilterControls';
import { ConfirmDialog } from './ConfirmDialog';
import { SessionEditModal } from './SessionEditModal';
import { SessionItemSkeleton } from './Skeleton';
import { SessionItem } from './SessionItem';
import type { ToastVariant } from './sidepanel/Toast';

export interface SessionListProps {
  sessions: Session[];
  isLoading?: boolean;
  onNotify?: (message: string, variant?: ToastVariant) => void;
}

export function SessionList({ sessions, isLoading, onNotify }: SessionListProps) {
  const deleteSession = useDeleteSession();
  const restoreSession = useRestoreSession();
  const updateSession = useUpdateSession();
  const updateWithCurrentWindow = useUpdateSessionWithCurrentWindow();
  const addCurrentTab = useAddCurrentTabToSession();
  const { enrichSession, enrichingSessionIds } = useSessionEnrichment();

  const [expandedSession, setExpandedSession] = useState<string | null>(null);
  const {
    searchQuery,
    setSearchQuery,
    selectedTags,
    availableTags,
    toggleTag,
    filteredSessions,
    hasActiveFilters,
    clearFilters,
  } = useSessionFilters(sessions);

  // Edit modal state
  const [editSession, setEditSession] = useState<Session | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);

  // Confirm delete dialog state
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const handleToggleExpanded = useCallback((sessionId: string) => {
    setExpandedSession((prev) => (prev === sessionId ? null : sessionId));
  }, []);

  const restoreTo = useCallback(
    (sessionId: string, target: RestoreTarget, describe: (name: string) => string) => {
      restoreSession.mutate(
        { id: sessionId, options: { target } },
        {
          onSuccess: (result) => {
            onNotify?.(describe(result.session.name), 'success');
          },
          onError: (error) => {
            onNotify?.(`Restore failed: ${getErrorMessage(error)}`, 'error');
          },
        }
      );
    },
    [restoreSession, onNotify]
  );

  const handleRestoreNewWindow = useCallback(
    (sessionId: string) => restoreTo(sessionId, 'new-window', (name) => `Restored "${name}"`),
    [restoreTo]
  );

  const handleRestoreInCurrentWindow = useCallback(
    (sessionId: string) =>
      restoreTo(sessionId, 'current-window', (name) => `Opened "${name}" in current window`),
    [restoreTo]
  );

  const handleUpdateWithCurrentWindow = useCallback(
    (sessionId: string) => {
      updateWithCurrentWindow.mutate(sessionId, {
        onSuccess: (updated) => {
          onNotify?.(`Updated "${updated.name}" with current window`, 'success');
        },
        onError: (error) => {
          onNotify?.(
            getErrorMessage(error, 'Failed to update Session'),
            'error'
          );
        },
      });
    },
    [updateWithCurrentWindow, onNotify]
  );

  const handleAddCurrentTab = useCallback(
    (sessionId: string) => {
      addCurrentTab.mutate(sessionId, {
        onSuccess: (updated) => {
          onNotify?.(`Added current tab to "${updated.name}"`, 'success');
        },
        onError: (error) => {
          onNotify?.(
            getErrorMessage(error, 'Failed to add current tab'),
            'error'
          );
        },
      });
    },
    [addCurrentTab, onNotify]
  );

  const handleRerunAI = useCallback(
    (session: Session) => {
      void enrichSession(session, { force: true }).then((updated) => {
        if (updated) {
          onNotify?.(`AI updated "${updated.name}"`, 'success');
        } else {
          onNotify?.('AI enrichment could not update this Session', 'error');
        }
      });
    },
    [enrichSession, onNotify]
  );

  const handleExportSession = useCallback(
    (session: Session) => {
      downloadJson(serializeSessions([session]), generateExportFilename(session.name));
      onNotify?.(`Exported "${session.name}"`, 'success');
    },
    [onNotify]
  );

  const handleEditSession = useCallback((session: Session) => {
    setEditSession(session);
    setIsEditModalOpen(true);
  }, []);

  const handleSaveEdit = useCallback(
    (id: string, updates: { name: string; summary?: string; tags: string[] }) => {
      updateSession.mutate(
        { id, updates },
        {
          onSuccess: () => {
            onNotify?.('Session updated', 'success');
          },
          onError: (error) => {
            onNotify?.(
              getErrorMessage(error, 'Failed to update Session'),
              'error'
            );
          },
        }
      );
    },
    [updateSession, onNotify]
  );

  const handleRequestDelete = useCallback((sessionId: string) => {
    setPendingDeleteId(sessionId);
  }, []);

  const handleConfirmDelete = useCallback(() => {
    if (!pendingDeleteId) return;
    deleteSession.mutate(pendingDeleteId, {
      onSuccess: () => {
        onNotify?.('Session deleted', 'info');
      },
      onError: (error) => {
        onNotify?.(
          getErrorMessage(error, 'Failed to delete Session'),
          'error'
        );
      },
    });
    setPendingDeleteId(null);
  }, [pendingDeleteId, deleteSession, onNotify]);

  return (
    <section className="flex flex-col flex-1 min-h-0" aria-label="Sessions">
      {/* Inline Search & Tag Filters */}
      <div className="px-3 py-2.5 border-b border-gray-200 dark:border-gray-800 space-y-2 bg-white dark:bg-gray-900">
        <SearchBar
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search Sessions, tabs, or tags..."
        />
        <FilterControls
          availableTags={availableTags}
          selectedTags={selectedTags}
          onToggleTag={toggleTag}
        />
      </div>

      {/* Inline Session List */}
      <div className="flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="divide-y divide-gray-200 dark:divide-gray-800">
            {[0, 1, 2].map((i) => (
              <SessionItemSkeleton key={i} />
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <div className="p-8 text-center text-gray-500 dark:text-gray-400">
            <svg
              className="w-10 h-10 mx-auto mb-3 text-gray-300 dark:text-gray-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M9 13h6m-3-3v6m5 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
              />
            </svg>
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
              No Sessions yet
            </p>
            <p className="text-xs mt-1">
              Click Save to capture your open tabs.
            </p>
          </div>
        ) : filteredSessions.length === 0 ? (
          <div className="p-8 text-center text-gray-500 dark:text-gray-400">
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
              No Sessions match your search or filters
            </p>
            <p className="text-xs mt-1">
              Try a different search term or clear your active filters.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-3 px-3 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/40 rounded-md transition-colors"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-gray-200 dark:divide-gray-800">
            {filteredSessions.map((session) => (
              <SessionItem
                key={session.id}
                session={session}
                isExpanded={expandedSession === session.id}
                isEnriching={enrichingSessionIds.has(session.id)}
                onToggle={handleToggleExpanded}
                onRestore={handleRestoreNewWindow}
                onRestoreInCurrentWindow={handleRestoreInCurrentWindow}
                onUpdateWithCurrentWindow={handleUpdateWithCurrentWindow}
                onAddCurrentTab={handleAddCurrentTab}
                onRerunAI={handleRerunAI}
                onDelete={handleRequestDelete}
                onExport={handleExportSession}
                onEdit={handleEditSession}
              />
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={pendingDeleteId !== null}
        title="Delete Session"
        message="Are you sure you want to delete this Session? This action cannot be undone."
        confirmLabel="Delete"
        variant="danger"
        onConfirm={handleConfirmDelete}
        onClose={() => setPendingDeleteId(null)}
      />

      <SessionEditModal
        isOpen={isEditModalOpen}
        session={editSession}
        onClose={() => setIsEditModalOpen(false)}
        onSave={handleSaveEdit}
      />
    </section>
  );
}
