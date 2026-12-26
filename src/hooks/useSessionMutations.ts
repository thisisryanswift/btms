import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Session, SessionTab } from '../types/session';
import { deleteSession, updateSession } from '../lib/storage';
import { QUERY_KEYS } from '../lib/constants';
import {
  addCurrentTabToSession,
  removeTabFromSession,
  saveAndCloseSession,
  saveSession,
  updateSessionWithCurrentWindow,
  updateTabInSession,
  type SaveSessionOptions,
  type UpdateSessionTabInput,
} from '../services/sessions/operations';
import {
  restoreSessionById,
  type RestoreSessionOptions,
} from '../services/sessions/restore';

export function useSaveSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (options: SaveSessionOptions = {}) => saveSession(options),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to save session:', error);
    },
  });
}

export function useSaveAndCloseSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (options: SaveSessionOptions = {}) => saveAndCloseSession(options),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to save and close session:', error);
    },
  });
}

/**
 * Backward-compatible alias for saving the current session without blocking on AI.
 */
export function useCaptureCurrentSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (
      options: SaveSessionOptions & {
        activeOnly?: boolean;
        useAINaming?: boolean;
      } = {}
    ) =>
      saveSession({
        name: options.name,
        scope: options.scope,
        tags: options.tags,
        onSaved: options.onSaved,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to capture session:', error);
    },
  });
}

export function useUpdateSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<Session> }) => {
      return await updateSession(id, updates);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to update session:', error);
    },
  });
}

export function useUpdateSessionWithCurrentWindow() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (sessionId: string) => updateSessionWithCurrentWindow(sessionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to update session with current window:', error);
    },
  });
}

export function useAddCurrentTabToSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (sessionId: string) => addCurrentTabToSession(sessionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to add current tab to session:', error);
    },
  });
}

export function useRemoveTabFromSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      sessionId,
      windowIndex,
      tabIndex,
      shownTab,
    }: {
      sessionId: string;
      windowIndex: number;
      tabIndex: number;
      shownTab: SessionTab;
    }) => removeTabFromSession(sessionId, windowIndex, tabIndex, shownTab),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to remove tab from session:', error);
    },
  });
}

export function useUpdateTabInSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      sessionId,
      windowIndex,
      tabIndex,
      updates,
      shownTab,
    }: {
      sessionId: string;
      windowIndex: number;
      tabIndex: number;
      updates: UpdateSessionTabInput;
      shownTab: SessionTab;
    }) => updateTabInSession(sessionId, windowIndex, tabIndex, updates, shownTab),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to update tab in session:', error);
    },
  });
}

export function useDeleteSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await deleteSession(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
  });
}

export type RestoreSessionVariables =
  | string
  | { id: string; options?: RestoreSessionOptions };

export function useRestoreSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (variables: RestoreSessionVariables) => {
      const id = typeof variables === 'string' ? variables : variables.id;
      const options = typeof variables === 'string' ? undefined : variables.options;
      return await restoreSessionById(id, options);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to restore session:', error);
    },
  });
}
