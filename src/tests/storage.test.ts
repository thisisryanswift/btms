import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Session, Snapshot, LiveState } from '../types/session';
import {
  SESSIONS_STORAGE_KEY,
  SNAPSHOTS_STORAGE_KEY,
  LIVE_STATE_STORAGE_KEY,
} from '../lib/constants';
import {
  getSessions,
  saveSessions,
  addSession,
  getSession,
  updateSession,
  deleteSession,
  getSnapshots,
  saveSnapshots,
  addSnapshot,
  getSnapshot,
  deleteSnapshot,
  clearSnapshots,
  getLiveState,
  saveLiveState,
  clearLiveState,
} from '../lib/storage';

function createMockSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'session-1',
    name: 'Work Research',
    summary: 'Docs and repos',
    tags: ['work'],
    windows: [
      {
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 101,
            savedId: 'tab-1',
            index: 0,
            url: 'https://example.com',
            title: 'Example',
            pinned: false,
            active: true,
          },
        ],
      },
    ],
    tabCount: 1,
    windowCount: 1,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  };
}

function createMockSnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    id: 'snapshot-1',
    trigger: 'periodic',
    createdAt: 1700000000000,
    windows: [
      {
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 201,
            index: 0,
            url: 'https://news.ycombinator.com',
            title: 'Hacker News',
            pinned: false,
            active: true,
          },
        ],
      },
    ],
    tabCount: 1,
    windowCount: 1,
    ...overrides,
  };
}

function createMockLiveState(overrides: Partial<LiveState> = {}): LiveState {
  return {
    windows: [
      {
        id: 2,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 301,
            index: 0,
            url: 'https://github.com',
            title: 'GitHub',
            pinned: false,
            active: true,
          },
        ],
      },
    ],
    tabCount: 1,
    windowCount: 1,
    updatedAt: 1700000001000,
    ...overrides,
  };
}

describe('storage (ADR-0003 split: sessions, snapshots, live_state)', () => {
  let localStore: Record<string, unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
    localStore = {};

    vi.mocked(chrome.storage.local.get).mockImplementation(async (keys?: any) => {
      if (typeof keys === 'string') {
        return keys in localStore ? { [keys]: localStore[keys] } : {};
      }
      if (Array.isArray(keys)) {
        const result: Record<string, unknown> = {};
        for (const k of keys) {
          if (k in localStore) result[k] = localStore[k];
        }
        return result;
      }
      return { ...localStore };
    });

    vi.mocked(chrome.storage.local.set).mockImplementation(async (items: Record<string, unknown>) => {
      Object.assign(localStore, items);
    });

    vi.mocked(chrome.storage.local.remove).mockImplementation(async (keys: any) => {
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const k of keyList) {
        delete localStore[k];
      }
    });
  });

  describe('storage keys', () => {
    it('uses separate keys for sessions, snapshots, and live_state', () => {
      expect(SESSIONS_STORAGE_KEY).toBe('sessions');
      expect(SNAPSHOTS_STORAGE_KEY).toBe('snapshots');
      expect(LIVE_STATE_STORAGE_KEY).toBe('live_state');
    });
  });

  describe('sessions CRUD', () => {
    it('returns empty array when no sessions exist', async () => {
      expect(await getSessions()).toEqual([]);
    });

    it('adds, retrieves, updates, and deletes sessions under the sessions key', async () => {
      const s1 = createMockSession({ id: 's1', name: 'First' });
      const s2 = createMockSession({ id: 's2', name: 'Second' });

      await addSession(s1);
      await addSession(s2);

      // Stored under `sessions` key only
      expect(Object.keys(localStore)).toEqual(['sessions']);
      const all = await getSessions();
      expect(all.map(s => s.id)).toEqual(['s2', 's1']);

      expect(await getSession('s1')).toEqual(s1);
      expect(await getSession('missing')).toBeNull();

      await updateSession('s1', { name: 'Renamed', tags: ['updated'] });
      const updated = await getSession('s1');
      expect(updated?.name).toBe('Renamed');
      expect(updated?.tags).toEqual(['updated']);
      expect(updated?.updatedAt).toBeGreaterThanOrEqual(s1.updatedAt);

      await deleteSession('s2');
      expect((await getSessions()).map(s => s.id)).toEqual(['s1']);

      await saveSessions([]);
      expect(await getSessions()).toEqual([]);
    });
  });

  describe('snapshots CRUD', () => {
    it('returns empty array when no snapshots exist', async () => {
      expect(await getSnapshots()).toEqual([]);
    });

    it('stores snapshots separately from sessions and supports CRUD + rolling cap', async () => {
      const session = createMockSession({ id: 's1' });
      await addSession(session);

      const snap1 = createMockSnapshot({ id: 'snap-1', trigger: 'startup', createdAt: 100 });
      const snap2 = createMockSnapshot({ id: 'snap-2', trigger: 'periodic', createdAt: 200 });
      const snap3 = createMockSnapshot({ id: 'snap-3', trigger: 'window_close', createdAt: 300 });

      await addSnapshot(snap1, 2);
      await addSnapshot(snap2, 2);
      await addSnapshot(snap3, 2);

      // Rolling cap of 2 keeps the 2 most recently added snapshots
      const snapshots = await getSnapshots();
      expect(snapshots.map(s => s.id)).toEqual(['snap-3', 'snap-2']);
      expect(await getSnapshot('snap-2')).toEqual(snap2);
      expect(await getSnapshot('snap-1')).toBeNull();

      // Sessions are unaffected
      expect(await getSessions()).toEqual([session]);
      expect(Object.keys(localStore).sort()).toEqual(['sessions', 'snapshots']);

      await deleteSnapshot('snap-3');
      expect((await getSnapshots()).map(s => s.id)).toEqual(['snap-2']);

      await saveSnapshots([snap1]);
      expect((await getSnapshots()).map(s => s.id)).toEqual(['snap-1']);

      await clearSnapshots();
      expect(await getSnapshots()).toEqual([]);
      expect(await getSessions()).toEqual([session]);
    });
  });

  describe('live_state CRUD', () => {
    it('returns null when no live state exists', async () => {
      expect(await getLiveState()).toBeNull();
    });

    it('saves, reads, and clears live_state without affecting sessions or snapshots', async () => {
      const session = createMockSession({ id: 's1' });
      const snapshot = createMockSnapshot({ id: 'snap-1' });
      const liveState = createMockLiveState();

      await addSession(session);
      await addSnapshot(snapshot);
      await saveLiveState(liveState);

      expect(Object.keys(localStore).sort()).toEqual(['live_state', 'sessions', 'snapshots']);
      expect(await getLiveState()).toEqual(liveState);

      await clearLiveState();
      expect(await getLiveState()).toBeNull();
      expect(await getSessions()).toEqual([session]);
      expect(await getSnapshots()).toEqual([snapshot]);
    });
  });

  describe('overlapping writes', () => {
    beforeEach(() => {
      // Real chrome.storage hands out copies, never shared references
      vi.mocked(chrome.storage.local.get).mockImplementation(async (keys?: any) =>
        structuredClone({ [keys]: localStore[keys] })
      );
      vi.mocked(chrome.storage.local.set).mockImplementation(async (items: any) => {
        Object.assign(localStore, structuredClone(items));
      });
    });

    it('keeps every session when saves overlap', async () => {
      await Promise.all(['a', 'b', 'c'].map((id) => addSession(createMockSession({ id }))));
      expect((await getSessions()).map((s) => s.id).sort()).toEqual(['a', 'b', 'c']);
    });

    it('does not resurrect a deleted session when an update overlaps', async () => {
      await saveSessions([createMockSession({ id: 'a' }), createMockSession({ id: 'b' })]);
      await Promise.all([deleteSession('a'), updateSession('b', { name: 'renamed' })]);
      expect(await getSessions()).toMatchObject([{ id: 'b', name: 'renamed' }]);
    });

    it('keeps every snapshot when windows close at the same time', async () => {
      await Promise.all(['a', 'b'].map((id) => addSnapshot(createMockSnapshot({ id }), 20)));
      expect((await getSnapshots()).map((s) => s.id).sort()).toEqual(['a', 'b']);
    });

    it('returns null and writes nothing when updating an unknown session', async () => {
      expect(await updateSession('missing', { name: 'x' })).toBeNull();
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });
  });
});
