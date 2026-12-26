import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  areWindowSetsEqual,
  captureAndSaveLiveState,
  createLiveStateDebouncer,
  hasMeaningfulTabs,
} from '../services/recovery/liveState';
import {
  SNAPSHOT_ALARM_NAME,
  capturePeriodicSnapshot,
  handleBrowserStartup,
  handleWindowRemoved,
  promoteSnapshotToSession,
  syncSnapshotAlarm,
} from '../services/recovery/snapshots';
import * as enrichmentModule from '../services/ai/enrichment';
import { DEFAULT_SETTINGS, type BTMSSettings } from '../types/settings';
import type { LiveState, Session, SessionWindow, Snapshot } from '../types/session';
import {
  LIVE_STATE_STORAGE_KEY,
  SESSIONS_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  SNAPSHOTS_STORAGE_KEY,
} from '../lib/constants';

function makeWindow(id: number, urls: string[]): SessionWindow {
  return {
    id,
    focused: id === 1,
    incognito: false,
    state: 'normal',
    tabs: urls.map((url, index) => ({
      id: id * 100 + index,
      index,
      url,
      title: `Title ${index}`,
      pinned: false,
      active: index === 0,
    })),
  };
}

describe('Live State tracking', () => {
  let localStore: Record<string, unknown>;
  let syncStore: Record<string, unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
    localStore = {};
    syncStore = { [SETTINGS_STORAGE_KEY]: structuredClone(DEFAULT_SETTINGS) };

    vi.mocked(chrome.storage.local.get).mockImplementation(async (keys) => {
      if (typeof keys === 'string') {
        return { [keys]: localStore[keys] };
      }
      return { ...localStore };
    });

    vi.mocked(chrome.storage.local.set).mockImplementation(async (items) => {
      Object.assign(localStore, items);
    });

    vi.mocked(chrome.storage.sync.get).mockImplementation(async (keys) => {
      if (typeof keys === 'string') {
        return { [keys]: syncStore[keys] };
      }
      return { ...syncStore };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('hasMeaningfulTabs', () => {
    it('returns false for empty windows or only blank/new-tab URLs', () => {
      expect(hasMeaningfulTabs([])).toBe(false);
      expect(hasMeaningfulTabs([makeWindow(1, [])])).toBe(false);
      expect(hasMeaningfulTabs([makeWindow(1, ['chrome://newtab/'])])).toBe(false);
      expect(hasMeaningfulTabs([makeWindow(1, ['about:newtab'])])).toBe(false);
      expect(hasMeaningfulTabs([makeWindow(1, ['about:blank'])])).toBe(false);
    });

    it('returns true when at least one non-blank tab exists', () => {
      expect(hasMeaningfulTabs([makeWindow(1, ['https://example.com'])])).toBe(true);
      expect(
        hasMeaningfulTabs([makeWindow(1, ['chrome://newtab/', 'https://docs.example.com'])])
      ).toBe(true);
    });
  });

  describe('areWindowSetsEqual', () => {
    it('returns true when windows and tab URLs match in order regardless of tab IDs', () => {
      const a = [makeWindow(1, ['https://a.com', 'https://b.com'])];
      const b = [makeWindow(99, ['https://a.com', 'https://b.com'])];
      expect(areWindowSetsEqual(a, b)).toBe(true);
    });

    it('returns false when URLs, order, or window counts differ', () => {
      const a = [makeWindow(1, ['https://a.com', 'https://b.com'])];
      const reordered = [makeWindow(1, ['https://b.com', 'https://a.com'])];
      const differentUrl = [makeWindow(1, ['https://a.com', 'https://c.com'])];
      const splitWindows = [makeWindow(1, ['https://a.com']), makeWindow(2, ['https://b.com'])];

      expect(areWindowSetsEqual(a, reordered)).toBe(false);
      expect(areWindowSetsEqual(a, differentUrl)).toBe(false);
      expect(areWindowSetsEqual(a, splitWindows)).toBe(false);
    });
  });

  describe('captureAndSaveLiveState', () => {
    it('captures normal windows respecting excludeUrls and saveIncognito and persists live_state', async () => {
      const customSettings: BTMSSettings = structuredClone(DEFAULT_SETTINGS);
      customSettings.privacy.excludeUrls = ['*secret.local*'];
      customSettings.privacy.saveIncognito = false;
      syncStore[SETTINGS_STORAGE_KEY] = customSettings;

      vi.mocked(chrome.windows.getAll as any).mockResolvedValue([
        {
          id: 1,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [
            { id: 10, index: 0, url: 'https://github.com', title: 'GitHub', active: true, pinned: false },
            { id: 11, index: 1, url: 'https://secret.local/admin', title: 'Secret', active: false, pinned: false },
          ],
        } as chrome.windows.Window,
        {
          id: 2,
          focused: false,
          incognito: true,
          state: 'normal',
          tabs: [
            { id: 20, index: 0, url: 'https://private.example.com', title: 'Private', active: true, pinned: false, incognito: true },
          ],
        } as chrome.windows.Window,
      ]);

      const result = await captureAndSaveLiveState();

      expect(result.windowCount).toBe(1);
      expect(result.tabCount).toBe(1);
      expect(result.windows[0].tabs.map((t) => t.url)).toEqual(['https://github.com']);

      const stored = localStore[LIVE_STATE_STORAGE_KEY] as LiveState;
      expect(stored).toBeDefined();
      expect(stored.tabCount).toBe(1);
      expect(stored.windows[0].id).toBe(1);
    });
  });

  describe('createLiveStateDebouncer', () => {
    it('coalesces rapid triggers into a single update and supports cancel', async () => {
      vi.useFakeTimers();
      const onFlush = vi.fn().mockResolvedValue(undefined);
      const debouncer = createLiveStateDebouncer(onFlush, 500);

      debouncer.schedule();
      debouncer.schedule();
      debouncer.schedule();

      expect(onFlush).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(499);
      expect(onFlush).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(onFlush).toHaveBeenCalledTimes(1);

      // Cancel prevents a scheduled flush from running
      debouncer.schedule();
      debouncer.cancel();
      await vi.advanceTimersByTimeAsync(1000);
      expect(onFlush).toHaveBeenCalledTimes(1);
    });
  });
});

describe('Snapshot recovery & promotion', () => {
  let localStore: Record<string, unknown>;
  let syncStore: Record<string, unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
    localStore = {};
    syncStore = { [SETTINGS_STORAGE_KEY]: structuredClone(DEFAULT_SETTINGS) };

    vi.mocked(chrome.storage.local.get).mockImplementation(async (keys) => {
      if (typeof keys === 'string') {
        return { [keys]: localStore[keys] };
      }
      return { ...localStore };
    });

    vi.mocked(chrome.storage.local.set).mockImplementation(async (items) => {
      Object.assign(localStore, items);
    });

    vi.mocked(chrome.storage.sync.get).mockImplementation(async (keys) => {
      if (typeof keys === 'string') {
        return { [keys]: syncStore[keys] };
      }
      return { ...syncStore };
    });

    vi.mocked(chrome.alarms.clear as any).mockResolvedValue(true);
    vi.mocked(chrome.alarms.create as any).mockResolvedValue(undefined);
    vi.mocked(chrome.windows.getAll as any).mockResolvedValue([]);
  });

  describe('handleWindowRemoved (window_close)', () => {
    it('promotes a closed window with meaningful tabs from live_state into a window_close Snapshot', async () => {
      const win1 = makeWindow(10, ['https://react.dev', 'https://vitest.dev']);
      const win2 = makeWindow(20, ['https://github.com']);
      localStore[LIVE_STATE_STORAGE_KEY] = {
        windows: [win1, win2],
        tabCount: 3,
        windowCount: 2,
        updatedAt: 1000,
      } satisfies LiveState;

      const snapshot = await handleWindowRemoved(10);

      expect(snapshot).not.toBeNull();
      expect(snapshot?.trigger).toBe('window_close');
      expect(snapshot?.windowCount).toBe(1);
      expect(snapshot?.tabCount).toBe(2);
      expect(snapshot?.windows[0].tabs.map((t) => t.url)).toEqual([
        'https://react.dev',
        'https://vitest.dev',
      ]);

      const snapshots = localStore[SNAPSHOTS_STORAGE_KEY] as Snapshot[];
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0].id).toBe(snapshot?.id);

      // Closed window is removed from live_state while remaining window stays
      const updatedLiveState = localStore[LIVE_STATE_STORAGE_KEY] as LiveState;
      expect(updatedLiveState.windowCount).toBe(1);
      expect(updatedLiveState.windows[0].id).toBe(20);
    });

    it('forgets every window when several close at once', async () => {
      localStore[LIVE_STATE_STORAGE_KEY] = {
        windows: [
          makeWindow(10, ['https://a.dev']),
          makeWindow(20, ['https://b.dev']),
          makeWindow(30, ['https://c.dev']),
        ],
        tabCount: 3,
        windowCount: 3,
        updatedAt: 1000,
      } satisfies LiveState;

      await Promise.all([handleWindowRemoved(10), handleWindowRemoved(20)]);

      const liveState = localStore[LIVE_STATE_STORAGE_KEY] as LiveState;
      expect(liveState.windows.map((w) => w.id)).toEqual([30]);
      expect(localStore[SNAPSHOTS_STORAGE_KEY]).toHaveLength(2);
    });

    it('recovers a window that a capture found missing before its close was handled', async () => {
      const [closing, open] = [makeWindow(10, ['https://a.dev']), makeWindow(20, ['https://b.dev'])];
      localStore[LIVE_STATE_STORAGE_KEY] = {
        windows: [closing, open],
        tabCount: 2,
        windowCount: 2,
        updatedAt: 1000,
      } satisfies LiveState;
      vi.mocked(chrome.windows.getAll as any).mockResolvedValue([open]);

      await captureAndSaveLiveState();
      const snapshot = await handleWindowRemoved(10);

      expect(snapshot?.windows[0].tabs.map((t) => t.url)).toEqual(['https://a.dev']);
      const liveState = localStore[LIVE_STATE_STORAGE_KEY] as LiveState;
      expect(liveState).toMatchObject({ tabCount: 1, windowCount: 1, windows: [{ id: 20 }] });
    });

    it('keeps a missing window only as far as the privacy settings allow', async () => {
      const mixed = makeWindow(10, ['https://a.dev', 'https://secret.dev']);
      const privateWindow = { ...makeWindow(30, ['https://private.dev']), incognito: true };
      const nowExcluded = makeWindow(20, ['https://secret.dev/open']);
      localStore[LIVE_STATE_STORAGE_KEY] = {
        windows: [mixed, privateWindow, nowExcluded],
        tabCount: 4,
        windowCount: 3,
        updatedAt: 1000,
      } satisfies LiveState;
      const settings = structuredClone(DEFAULT_SETTINGS);
      settings.privacy.excludeUrls = ['*secret.dev*'];
      vi.mocked(chrome.windows.getAll as any).mockResolvedValue([nowExcluded]);

      await captureAndSaveLiveState(settings);

      const liveState = localStore[LIVE_STATE_STORAGE_KEY] as LiveState;
      expect(liveState.windows.map((w) => [w.id, w.tabs.map((t) => t.url)])).toEqual([
        [10, ['https://a.dev']],
      ]);
      expect(liveState).toMatchObject({ tabCount: 1, windowCount: 1 });
    });

    it('does not let a capture that began before the close bring the window back', async () => {
      const open = [makeWindow(10, ['https://a.dev']), makeWindow(20, ['https://b.dev'])];
      localStore[LIVE_STATE_STORAGE_KEY] = {
        windows: open,
        tabCount: 2,
        windowCount: 2,
        updatedAt: 1000,
      } satisfies LiveState;

      let finishCapture = (_windows: unknown) => {};
      vi.mocked(chrome.windows.getAll as any).mockReturnValueOnce(
        new Promise((resolve) => (finishCapture = resolve))
      );
      const capture = captureAndSaveLiveState();
      await vi.waitFor(() => expect(chrome.windows.getAll).toHaveBeenCalled());
      const removal = handleWindowRemoved(10);
      await new Promise((resolve) => setTimeout(resolve, 10));
      finishCapture(open);
      await Promise.all([capture, removal]);

      const liveState = localStore[LIVE_STATE_STORAGE_KEY] as LiveState;
      expect(liveState.windows.map((w) => w.id)).toEqual([20]);
      expect(localStore[SNAPSHOTS_STORAGE_KEY]).toHaveLength(1);
    });

    it('skips creating a Snapshot if the closed window only contained a single new tab', async () => {
      localStore[LIVE_STATE_STORAGE_KEY] = {
        windows: [makeWindow(10, ['chrome://newtab/'])],
        tabCount: 1,
        windowCount: 1,
        updatedAt: 1000,
      } satisfies LiveState;

      const snapshot = await handleWindowRemoved(10);

      expect(snapshot).toBeNull();
      expect(localStore[SNAPSHOTS_STORAGE_KEY]).toBeUndefined();
    });

    it('does not create a Snapshot when snapshots are disabled in settings', async () => {
      const disabledSettings = structuredClone(DEFAULT_SETTINGS);
      disabledSettings.snapshots.enabled = false;
      syncStore[SETTINGS_STORAGE_KEY] = disabledSettings;

      localStore[LIVE_STATE_STORAGE_KEY] = {
        windows: [makeWindow(10, ['https://example.com'])],
        tabCount: 1,
        windowCount: 1,
        updatedAt: 1000,
      } satisfies LiveState;

      const snapshot = await handleWindowRemoved(10);
      expect(snapshot).toBeNull();
      expect(localStore[SNAPSHOTS_STORAGE_KEY]).toBeUndefined();
    });
  });

  describe('handleBrowserStartup (startup)', () => {
    it('promotes prior live_state to a startup Snapshot if non-empty and different from latest, then refreshes live_state', async () => {
      localStore[LIVE_STATE_STORAGE_KEY] = {
        windows: [makeWindow(1, ['https://crash-site.dev', 'https://docs.dev'])],
        tabCount: 2,
        windowCount: 1,
        updatedAt: 1000,
      } satisfies LiveState;

      vi.mocked(chrome.windows.getAll as any).mockResolvedValue([
        {
          id: 50,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [
            { id: 500, index: 0, url: 'https://fresh-start.dev', title: 'Fresh', active: true, pinned: false },
          ],
        } as chrome.windows.Window,
      ]);

      const snapshot = await handleBrowserStartup();

      expect(snapshot).not.toBeNull();
      expect(snapshot?.trigger).toBe('startup');
      expect(snapshot?.windows[0].tabs.map((t) => t.url)).toEqual([
        'https://crash-site.dev',
        'https://docs.dev',
      ]);

      const snapshots = localStore[SNAPSHOTS_STORAGE_KEY] as Snapshot[];
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0].trigger).toBe('startup');

      // live_state is refreshed with current browser windows
      const refreshedLiveState = localStore[LIVE_STATE_STORAGE_KEY] as LiveState;
      expect(refreshedLiveState.windows[0].tabs.map((t) => t.url)).toEqual([
        'https://fresh-start.dev',
      ]);
      expect(chrome.alarms.create).toHaveBeenCalledWith(SNAPSHOT_ALARM_NAME, {
        delayInMinutes: DEFAULT_SETTINGS.snapshots.intervalMinutes,
        periodInMinutes: DEFAULT_SETTINGS.snapshots.intervalMinutes,
      });
    });

    it('skips startup Snapshot when prior live_state is identical to the latest Snapshot', async () => {
      const priorWindows = [makeWindow(1, ['https://same.dev'])];
      localStore[LIVE_STATE_STORAGE_KEY] = {
        windows: priorWindows,
        tabCount: 1,
        windowCount: 1,
        updatedAt: 1000,
      } satisfies LiveState;
      localStore[SNAPSHOTS_STORAGE_KEY] = [
        {
          id: 'snapshot_existing',
          trigger: 'periodic',
          createdAt: 900,
          windows: priorWindows,
          tabCount: 1,
          windowCount: 1,
        },
      ] satisfies Snapshot[];

      const snapshot = await handleBrowserStartup();

      expect(snapshot).toBeNull();
      expect((localStore[SNAPSHOTS_STORAGE_KEY] as Snapshot[]).length).toBe(1);
    });
  });

  describe('capturePeriodicSnapshot (periodic)', () => {
    it('captures open windows, skips unchanged browser state, and enforces maxSnapshots rolling cap', async () => {
      const settings = structuredClone(DEFAULT_SETTINGS);
      settings.snapshots.maxSnapshots = 2;
      syncStore[SETTINGS_STORAGE_KEY] = settings;

      vi.mocked(chrome.windows.getAll as any).mockResolvedValue([
        {
          id: 1,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [
            { id: 1, index: 0, url: 'https://one.dev', title: 'One', active: true, pinned: false },
          ],
        } as chrome.windows.Window,
      ]);

      const first = await capturePeriodicSnapshot();
      expect(first).not.toBeNull();
      expect(first?.trigger).toBe('periodic');
      expect((localStore[SNAPSHOTS_STORAGE_KEY] as Snapshot[]).length).toBe(1);

      // Identical state is diff-deduped
      const duplicate = await capturePeriodicSnapshot();
      expect(duplicate).toBeNull();
      expect((localStore[SNAPSHOTS_STORAGE_KEY] as Snapshot[]).length).toBe(1);

      // Changed state creates a second snapshot
      vi.mocked(chrome.windows.getAll as any).mockResolvedValue([
        {
          id: 1,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [
            { id: 1, index: 0, url: 'https://two.dev', title: 'Two', active: true, pinned: false },
          ],
        } as chrome.windows.Window,
      ]);
      const second = await capturePeriodicSnapshot();
      expect(second).not.toBeNull();
      expect((localStore[SNAPSHOTS_STORAGE_KEY] as Snapshot[]).length).toBe(2);

      // Third distinct state evicts the oldest snapshot (rolling cap = 2)
      vi.mocked(chrome.windows.getAll as any).mockResolvedValue([
        {
          id: 1,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [
            { id: 1, index: 0, url: 'https://three.dev', title: 'Three', active: true, pinned: false },
          ],
        } as chrome.windows.Window,
      ]);
      const third = await capturePeriodicSnapshot();
      expect(third).not.toBeNull();

      const stored = localStore[SNAPSHOTS_STORAGE_KEY] as Snapshot[];
      expect(stored).toHaveLength(2);
      expect(stored.map((s) => s.id)).toEqual([third!.id, second!.id]);
    });
  });

  describe('syncSnapshotAlarm', () => {
    it('clears and recreates alarm when enabled, and only clears when disabled', async () => {
      const enabledSettings = structuredClone(DEFAULT_SETTINGS);
      enabledSettings.snapshots.enabled = true;
      enabledSettings.snapshots.intervalMinutes = 10;

      await syncSnapshotAlarm(enabledSettings);
      expect(chrome.alarms.clear).toHaveBeenCalledWith(SNAPSHOT_ALARM_NAME);
      expect(chrome.alarms.create).toHaveBeenCalledWith(SNAPSHOT_ALARM_NAME, {
        delayInMinutes: 10,
        periodInMinutes: 10,
      });

      vi.clearAllMocks();
      const disabledSettings = structuredClone(DEFAULT_SETTINGS);
      disabledSettings.snapshots.enabled = false;

      await syncSnapshotAlarm(disabledSettings);
      expect(chrome.alarms.clear).toHaveBeenCalledWith(SNAPSHOT_ALARM_NAME);
      expect(chrome.alarms.create).not.toHaveBeenCalled();
    });
  });

  describe('syncSnapshotAlarm countdown', () => {
    it('leaves a matching alarm running, but reschedules when the interval changes', async () => {
      vi.mocked(chrome.alarms.get as any).mockResolvedValue({
        name: SNAPSHOT_ALARM_NAME,
        periodInMinutes: DEFAULT_SETTINGS.snapshots.intervalMinutes,
      });
      try {
        await syncSnapshotAlarm(structuredClone(DEFAULT_SETTINGS));
        expect(chrome.alarms.clear).not.toHaveBeenCalled();
        expect(chrome.alarms.create).not.toHaveBeenCalled();

        const faster = structuredClone(DEFAULT_SETTINGS);
        faster.snapshots.intervalMinutes = 5;
        await syncSnapshotAlarm(faster);
        expect(chrome.alarms.create).toHaveBeenCalledWith(SNAPSHOT_ALARM_NAME, {
          delayInMinutes: 5,
          periodInMinutes: 5,
        });
      } finally {
        vi.mocked(chrome.alarms.get as any).mockReset();
      }
    });
  });

  describe('promoteSnapshotToSession', () => {
    it('copies a Snapshot into sessions with a new UUID and triggers async AI enrichment', async () => {
      const enrichSpy = vi
        .spyOn(enrichmentModule, 'enrichSessionInBackground')
        .mockResolvedValue(null);

      const snapshot: Snapshot = {
        id: 'snapshot_abc',
        trigger: 'window_close',
        createdAt: 1000,
        windows: [makeWindow(1, ['https://github.com/org/repo', 'https://vitejs.dev'])],
        tabCount: 2,
        windowCount: 1,
      };
      localStore[SNAPSHOTS_STORAGE_KEY] = [snapshot];

      const session = await promoteSnapshotToSession('snapshot_abc');

      expect(session.id).not.toBe(snapshot.id);
      expect(session.id.startsWith('snapshot_')).toBe(false);
      expect(session.name).toBe('github.com (2 tabs)');
      expect(session.tabCount).toBe(2);
      expect(session.windowCount).toBe(1);

      const sessions = localStore[SESSIONS_STORAGE_KEY] as Session[];
      expect(sessions).toHaveLength(1);
      expect(sessions[0].id).toBe(session.id);

      expect(enrichSpy).toHaveBeenCalledTimes(1);
      expect(enrichSpy).toHaveBeenCalledWith(session, { preserveName: false });

      enrichSpy.mockRestore();
    });

    it('preserves custom name when provided and skips enrichment if enrich=false', async () => {
      const enrichSpy = vi
        .spyOn(enrichmentModule, 'enrichSessionInBackground')
        .mockResolvedValue(null);

      localStore[SNAPSHOTS_STORAGE_KEY] = [
        {
          id: 'snapshot_xyz',
          trigger: 'startup',
          createdAt: 1000,
          windows: [makeWindow(1, ['https://example.com'])],
          tabCount: 1,
          windowCount: 1,
        },
      ] satisfies Snapshot[];

      const session = await promoteSnapshotToSession('snapshot_xyz', {
        name: 'Recovered Work',
        enrich: false,
      });

      expect(session.name).toBe('Recovered Work');
      expect(enrichSpy).not.toHaveBeenCalled();
      enrichSpy.mockRestore();
    });

    it('throws when Snapshot ID does not exist', async () => {
      await expect(promoteSnapshotToSession('missing-id')).rejects.toThrow(
        'Snapshot missing-id not found'
      );
    });
  });
});
