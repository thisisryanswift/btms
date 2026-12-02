import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Snapshot } from '../types/session';
import { clearSnapshots, deleteSnapshot, getSnapshots } from '../lib/storage';
import { QUERY_KEYS, SNAPSHOTS_STORAGE_KEY } from '../lib/constants';
import {
  promoteSnapshotToSession,
  restoreSnapshotById,
  type PromoteSnapshotOptions,
} from '../services/recovery/snapshots';
import type { RestoreSessionOptions } from '../services/sessions/restore';

async function getAllSnapshotsFromStorage(): Promise<Snapshot[]> {
  try {
    return await getSnapshots();
  } catch (error) {
    console.error('Failed to get snapshots:', error);
    return [];
  }
}

export function useSnapshots() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const listener = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName === 'local' && SNAPSHOTS_STORAGE_KEY in changes) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.snapshots });
      }
    };

    chrome.storage.onChanged.addListener(listener);
    return () => {
      chrome.storage.onChanged.removeListener(listener);
    };
  }, [queryClient]);

  return useQuery({
    queryKey: QUERY_KEYS.snapshots,
    queryFn: getAllSnapshotsFromStorage,
    staleTime: 2 * 60 * 1000,
  });
}

export function useDeleteSnapshot() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await deleteSnapshot(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.snapshots });
    },
  });
}

export function useClearSnapshots() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      await clearSnapshots();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.snapshots });
    },
  });
}

export type PromoteSnapshotVariables =
  | string
  | { id: string; options?: PromoteSnapshotOptions };

export function usePromoteSnapshotToSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (variables: PromoteSnapshotVariables) => {
      const id = typeof variables === 'string' ? variables : variables.id;
      const options = typeof variables === 'string' ? undefined : variables.options;
      return await promoteSnapshotToSession(id, options);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to promote snapshot to session:', error);
    },
  });
}

export type RestoreSnapshotVariables =
  | string
  | { id: string; options?: RestoreSessionOptions };

export function useRestoreSnapshot() {
  return useMutation({
    mutationFn: async (variables: RestoreSnapshotVariables) => {
      const id = typeof variables === 'string' ? variables : variables.id;
      const options = typeof variables === 'string' ? undefined : variables.options;
      return await restoreSnapshotById(id, options);
    },
    onError: (error) => {
      console.error('❌ Failed to restore snapshot:', error);
    },
  });
}
