import { useCallback, useMemo, useState } from 'react';
import type { Session } from '../types/session';

function matchesQuery(session: Session, query: string): boolean {
  const includesQuery = (text?: string) => Boolean(text?.toLowerCase().includes(query));
  return (
    includesQuery(session.name) ||
    includesQuery(session.summary) ||
    session.tags.some(includesQuery) ||
    session.windows.some((win) =>
      win.tabs.some((tab) => includesQuery(tab.title) || includesQuery(tab.url))
    )
  );
}

/** Search text and tag filters shared by the Side Panel and Manager Session lists */
export function useSessionFilters(sessions: Session[]) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const availableTags = useMemo(
    () =>
      [...new Set(sessions.flatMap((session) => session.tags))].sort((a, b) => a.localeCompare(b)),
    [sessions]
  );

  // A tag that no longer exists has no button to deselect it, so it must not keep filtering
  const activeTags = useMemo(
    () => selectedTags.filter((tag) => availableTags.includes(tag)),
    [selectedTags, availableTags]
  );

  const query = searchQuery.trim().toLowerCase();

  const filteredSessions = useMemo(
    () =>
      sessions.filter(
        (session) =>
          activeTags.every((tag) => session.tags.includes(tag)) &&
          (!query || matchesQuery(session, query))
      ),
    [sessions, query, activeTags]
  );

  const toggleTag = useCallback((tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  }, []);

  const clearFilters = useCallback(() => {
    setSearchQuery('');
    setSelectedTags([]);
  }, []);

  return {
    searchQuery,
    setSearchQuery,
    selectedTags,
    availableTags,
    toggleTag,
    filteredSessions,
    hasActiveFilters: query.length > 0 || activeTags.length > 0,
    clearFilters,
  };
}
