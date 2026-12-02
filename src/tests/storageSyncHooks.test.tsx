import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  SESSIONS_STORAGE_KEY,
  SNAPSHOTS_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
} from '../lib/constants';
import { useSessions } from '../hooks/useSession';
import { useSnapshots } from '../hooks/useSnapshots';
import { useSettings } from '../hooks/useSettings';
import { DEFAULT_SETTINGS } from '../types/settings';
import type { Session, Snapshot } from '../types/session';

type StorageChangeListener = (
  changes: { [key: string]: chrome.storage.StorageChange },
  areaName: string
) => void;

function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

describe('chrome.storage.onChanged cross-context sync hooks', () => {
  let listeners: Set<StorageChangeListener>;
  let localStore: Record<string, unknown>;
  let syncStore: Record<string, unknown>;
  let queryClient: QueryClient;

  function emitStorageChange(
    changes: { [key: string]: chrome.storage.StorageChange },
    areaName: 'local' | 'sync'
  ) {
    for (const listener of Array.from(listeners)) {
      listener(changes, areaName);
    }
  }

  beforeEach(() => {
    vi.clearAllMocks();
    listeners = new Set();
    localStore = {};
    syncStore = {};
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    vi.mocked(chrome.storage.onChanged.addListener).mockImplementation((fn: any) => {
      listeners.add(fn);
    });
    vi.mocked(chrome.storage.onChanged.removeListener).mockImplementation((fn: any) => {
      listeners.delete(fn);
    });

    vi.mocked(chrome.storage.local.get).mockImplementation(async (keys?: any) => {
      if (typeof keys === 'string') {
        return keys in localStore ? { [keys]: localStore[keys] } : {};
      }
      return { ...localStore };
    });

    vi.mocked(chrome.storage.sync.get).mockImplementation(async (keys?: any) => {
      if (typeof keys === 'string') {
        return keys in syncStore ? { [keys]: syncStore[keys] } : {};
      }
      return { ...syncStore };
    });
  });

  it('useSessions invalidates on local sessions change and cleans up listener on unmount', async () => {
    const initialSession: Session = {
      id: 's1',
      name: 'Initial',
      tags: [],
      windows: [],
      tabCount: 0,
      windowCount: 0,
      createdAt: 100,
      updatedAt: 100,
    };
    const updatedSession: Session = { ...initialSession, id: 's2', name: 'Added from Manager' };
    localStore[SESSIONS_STORAGE_KEY] = [initialSession];

    const { result, unmount } = renderHook(() => useSessions(), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => expect(result.current.data).toEqual([initialSession]));
    expect(listeners.size).toBe(1);

    // Unrelated area or key should not trigger refetch
    const getCountBefore = vi.mocked(chrome.storage.local.get).mock.calls.length;
    act(() => {
      emitStorageChange({ [SNAPSHOTS_STORAGE_KEY]: { newValue: [] } }, 'local');
      emitStorageChange({ [SESSIONS_STORAGE_KEY]: { newValue: [] } }, 'sync');
    });
    expect(vi.mocked(chrome.storage.local.get).mock.calls.length).toBe(getCountBefore);

    // Local sessions change invalidates cache and refetches
    localStore[SESSIONS_STORAGE_KEY] = [updatedSession, initialSession];
    act(() => {
      emitStorageChange(
        { [SESSIONS_STORAGE_KEY]: { newValue: localStore[SESSIONS_STORAGE_KEY] } },
        'local'
      );
    });

    await waitFor(() =>
      expect(result.current.data?.map((s) => s.id)).toEqual(['s2', 's1'])
    );

    unmount();
    expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it('useSnapshots invalidates on local snapshots change and cleans up listener on unmount', async () => {
    const snap1: Snapshot = {
      id: 'snap-1',
      trigger: 'periodic',
      createdAt: 100,
      windows: [],
      tabCount: 0,
      windowCount: 0,
    };
    const snap2: Snapshot = { ...snap1, id: 'snap-2', trigger: 'window_close', createdAt: 200 };
    localStore[SNAPSHOTS_STORAGE_KEY] = [snap1];

    const { result, unmount } = renderHook(() => useSnapshots(), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => expect(result.current.data).toEqual([snap1]));
    expect(listeners.size).toBe(1);

    // Local snapshots change invalidates cache and refetches
    localStore[SNAPSHOTS_STORAGE_KEY] = [snap2, snap1];
    act(() => {
      emitStorageChange(
        { [SNAPSHOTS_STORAGE_KEY]: { newValue: localStore[SNAPSHOTS_STORAGE_KEY] } },
        'local'
      );
    });

    await waitFor(() =>
      expect(result.current.data?.map((s) => s.id)).toEqual(['snap-2', 'snap-1'])
    );

    unmount();
    expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it('useSettings invalidates on sync btms_settings change and cleans up listener on unmount', async () => {
    syncStore[SETTINGS_STORAGE_KEY] = { appearance: { theme: 'light' } };

    const { result, unmount } = renderHook(() => useSettings(), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => expect(result.current.data?.appearance.theme).toBe('light'));
    expect(listeners.size).toBe(1);

    // Sync settings change updates query cache
    syncStore[SETTINGS_STORAGE_KEY] = {
      ...DEFAULT_SETTINGS,
      appearance: { theme: 'dark' },
    };
    act(() => {
      emitStorageChange(
        { [SETTINGS_STORAGE_KEY]: { newValue: syncStore[SETTINGS_STORAGE_KEY] } },
        'sync'
      );
    });

    await waitFor(() => expect(result.current.data?.appearance.theme).toBe('dark'));

    unmount();
    expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });
});
