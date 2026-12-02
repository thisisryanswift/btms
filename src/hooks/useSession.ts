import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session } from '../types/session';
import { getSessions } from '../lib/storage';
import { QUERY_KEYS, SESSIONS_STORAGE_KEY } from '../lib/constants';

// Re-export centralized query keys for convenience
export { QUERY_KEYS };

async function getAllSessionsFromStorage(): Promise<Session[]> {
  try {
    return await getSessions();
  } catch (error) {
    console.error('Failed to get sessions:', error);
    return [];
  }
}

async function getStatsFromStorage(): Promise<{ count: number; totalTabs: number }> {
  try {
    const sessions = await getAllSessionsFromStorage();
    const totalTabs = sessions.reduce((sum, s) => sum + (s.tabCount || 0), 0);
    return { count: sessions.length, totalTabs };
  } catch (error) {
    console.error('Failed to get stats:', error);
    return { count: 0, totalTabs: 0 };
  }
}

function useSessionsStorageSync(): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    const listener = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName === 'local' && SESSIONS_STORAGE_KEY in changes) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
      }
    };

    chrome.storage.onChanged.addListener(listener);
    return () => {
      chrome.storage.onChanged.removeListener(listener);
    };
  }, [queryClient]);
}

// Read Hooks
export function useSessions() {
  useSessionsStorageSync();

  return useQuery({
    queryKey: QUERY_KEYS.sessions,
    queryFn: getAllSessionsFromStorage,
    staleTime: 2 * 60 * 1000, // 2 minutes
  });
}

// Session Stats
export function useSessionStats() {
  useSessionsStorageSync();

  return useQuery({
    queryKey: QUERY_KEYS.sessionStats,
    queryFn: getStatsFromStorage,
    staleTime: 1 * 60 * 1000, // 1 minute
  });
}

// Re-export session mutation hooks for convenient single-import usage
export {
  useSaveSession,
  useSaveAndCloseSession,
  useCaptureCurrentSession,
  useUpdateSession,
  useUpdateSessionWithCurrentWindow,
  useAddCurrentTabToSession,
  useRemoveTabFromSession,
  useUpdateTabInSession,
  useDeleteSession,
  useRestoreSession,
  type RestoreSessionVariables,
} from './useSessionMutations';
