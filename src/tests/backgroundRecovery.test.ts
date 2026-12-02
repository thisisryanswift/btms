import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DEFAULT_SETTINGS } from '../types/settings';
import type { LiveState, Snapshot } from '../types/session';
import {
  LIVE_STATE_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  SNAPSHOTS_STORAGE_KEY,
} from '../lib/constants';
import { LIVE_STATE_DEBOUNCE_MS } from '../services/recovery/liveState';
import { SNAPSHOT_ALARM_NAME } from '../services/recovery/snapshots';

type ListenerFn = (...args: any[]) => any;

function createEventMock() {
  const listeners: ListenerFn[] = [];
  return {
    listeners,
    addListener: vi.fn((fn: ListenerFn) => {
      listeners.push(fn);
    }),
    removeListener: vi.fn((fn: ListenerFn) => {
      const idx = listeners.indexOf(fn);
      if (idx >= 0) listeners.splice(idx, 1);
    }),
    async emit(...args: any[]) {
      for (const fn of [...listeners]) {
        await fn(...args);
      }
    },
  };
}

describe('MV3 Background Service Worker (entrypoints/background.ts)', () => {
  let localStore: Record<string, unknown>;
  let syncStore: Record<string, unknown>;
  let actionOnClicked: ReturnType<typeof createEventMock>;
  let alarmsOnAlarm: ReturnType<typeof createEventMock>;
  let runtimeOnStartup: ReturnType<typeof createEventMock>;
  let runtimeOnInstalled: ReturnType<typeof createEventMock>;
  let windowsOnRemoved: ReturnType<typeof createEventMock>;
  let tabsOnCreated: ReturnType<typeof createEventMock>;
  let tabsOnUpdated: ReturnType<typeof createEventMock>;
  let tabsOnRemoved: ReturnType<typeof createEventMock>;
  let storageOnChanged: ReturnType<typeof createEventMock>;
  let sidePanelOpen: ReturnType<typeof vi.fn>;

  async function bootBackground() {
    vi.resetModules();
    (globalThis as any).defineBackground = (main: () => void) => main;
    const mod = await import('../../entrypoints/background');
    const main = mod.default as unknown as () => void;
    main();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStore = {};
    syncStore = { [SETTINGS_STORAGE_KEY]: structuredClone(DEFAULT_SETTINGS) };

    actionOnClicked = createEventMock();
    alarmsOnAlarm = createEventMock();
    runtimeOnStartup = createEventMock();
    runtimeOnInstalled = createEventMock();
    windowsOnRemoved = createEventMock();
    tabsOnCreated = createEventMock();
    tabsOnUpdated = createEventMock();
    tabsOnRemoved = createEventMock();
    storageOnChanged = createEventMock();
    sidePanelOpen = vi.fn().mockResolvedValue(undefined);

    Object.assign(globalThis.chrome, {
      action: { onClicked: actionOnClicked },
      sidePanel: { open: sidePanelOpen },
      alarms: {
        create: vi.fn().mockResolvedValue(undefined),
        clear: vi.fn().mockResolvedValue(true),
        get: vi.fn(),
        getAll: vi.fn(),
        onAlarm: alarmsOnAlarm,
      },
      runtime: {
        ...globalThis.chrome.runtime,
        onStartup: runtimeOnStartup,
        onInstalled: runtimeOnInstalled,
      },
      windows: {
        ...globalThis.chrome.windows,
        getAll: vi.fn().mockResolvedValue([]),
        onRemoved: windowsOnRemoved,
      },
      tabs: {
        ...globalThis.chrome.tabs,
        onCreated: tabsOnCreated,
        onUpdated: tabsOnUpdated,
        onRemoved: tabsOnRemoved,
      },
      storage: {
        ...globalThis.chrome.storage,
        onChanged: storageOnChanged,
        local: {
          ...globalThis.chrome.storage.local,
          get: vi.fn(async (keys: string | string[]) => {
            if (typeof keys === 'string') return { [keys]: localStore[keys] };
            return { ...localStore };
          }),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(localStore, items);
          }),
          remove: vi.fn(async (key: string) => {
            delete localStore[key];
          }),
        },
        sync: {
          ...globalThis.chrome.storage.sync,
          get: vi.fn(async (keys: string | string[]) => {
            if (typeof keys === 'string') return { [keys]: syncStore[keys] };
            return { ...syncStore };
          }),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(syncStore, items);
          }),
        },
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as any).defineBackground;
  });

  it('registers all MV3 Chrome event listeners synchronously at top level before any await', async () => {
    // Make storage.sync.get stay pending forever to prove NO listener waits on an await
    vi.mocked(chrome.storage.sync.get).mockImplementation(
      () => new Promise(() => {}) as any
    );

    await bootBackground();

    expect(actionOnClicked.addListener).toHaveBeenCalledTimes(1);
    expect(alarmsOnAlarm.addListener).toHaveBeenCalledTimes(1);
    expect(runtimeOnStartup.addListener).toHaveBeenCalledTimes(1);
    expect(runtimeOnInstalled.addListener).toHaveBeenCalledTimes(1);
    expect(windowsOnRemoved.addListener).toHaveBeenCalledTimes(1);
    expect(tabsOnCreated.addListener).toHaveBeenCalledTimes(1);
    expect(tabsOnUpdated.addListener).toHaveBeenCalledTimes(1);
    expect(tabsOnRemoved.addListener).toHaveBeenCalledTimes(1);
    expect(storageOnChanged.addListener).toHaveBeenCalledTimes(1);
  });

  it('does NOT trigger startup recovery on ordinary service worker wake-up, only on runtime.onStartup', async () => {
    localStore[LIVE_STATE_STORAGE_KEY] = {
      windows: [
        {
          id: 1,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [
            { id: 10, index: 0, url: 'https://prior-run.dev', title: 'Prior', pinned: false, active: true },
          ],
        },
      ],
      tabCount: 1,
      windowCount: 1,
      updatedAt: 500,
    } satisfies LiveState;

    // Wake up service worker
    await bootBackground();
    await Promise.resolve();

    // No startup snapshot created on SW wake-up
    expect(localStore[SNAPSHOTS_STORAGE_KEY]).toBeUndefined();

    // Now simulate actual Chrome startup
    await runtimeOnStartup.emit();

    const snapshots = localStore[SNAPSHOTS_STORAGE_KEY] as Snapshot[];
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].trigger).toBe('startup');
    expect(snapshots[0].windows[0].tabs[0].url).toBe('https://prior-run.dev');
  });

  it('cancels pending debounced Live State update on window close so closed window tabs are preserved', async () => {
    vi.useFakeTimers();
    localStore[LIVE_STATE_STORAGE_KEY] = {
      windows: [
        {
          id: 42,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [
            { id: 1, index: 0, url: 'https://important.dev', title: 'Important', pinned: false, active: true },
          ],
        },
      ],
      tabCount: 1,
      windowCount: 1,
      updatedAt: 1000,
    } satisfies LiveState;

    // Simulate Chrome returning no windows once window 42 is closing
    vi.mocked(chrome.windows.getAll as any).mockResolvedValue([]);

    await bootBackground();

    // Chrome fires tabs.onRemoved right before windows.onRemoved
    tabsOnRemoved.listeners[0](1, { windowId: 42, isWindowClosing: true });
    await windowsOnRemoved.emit(42);

    // Advance timers past debounce window — pending tab removal must NOT overwrite anything
    await vi.advanceTimersByTimeAsync(LIVE_STATE_DEBOUNCE_MS + 100);

    const snapshots = localStore[SNAPSHOTS_STORAGE_KEY] as Snapshot[];
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].trigger).toBe('window_close');
    expect(snapshots[0].windows[0].tabs[0].url).toBe('https://important.dev');
  });

  it('debounces tab mutations into Live State updates', async () => {
    vi.useFakeTimers();
    vi.mocked(chrome.windows.getAll as any).mockResolvedValue([
      {
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          { id: 10, index: 0, url: 'https://mutated.dev', title: 'Mutated', active: true, pinned: false },
        ],
      } as chrome.windows.Window,
    ]);

    await bootBackground();

    tabsOnCreated.listeners[0]({ id: 10 });
    tabsOnUpdated.listeners[0](10, { status: 'complete' }, { id: 10 });

    expect(localStore[LIVE_STATE_STORAGE_KEY]).toBeUndefined();

    await vi.advanceTimersByTimeAsync(LIVE_STATE_DEBOUNCE_MS + 10);

    const liveState = localStore[LIVE_STATE_STORAGE_KEY] as LiveState;
    expect(liveState).toBeDefined();
    expect(liveState.windows[0].tabs[0].url).toBe('https://mutated.dev');
  });

  it('awaits settings inside periodic alarm handler and captures a periodic Snapshot', async () => {
    vi.mocked(chrome.windows.getAll as any).mockResolvedValue([
      {
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          { id: 10, index: 0, url: 'https://periodic.dev', title: 'Periodic', active: true, pinned: false },
        ],
      } as chrome.windows.Window,
    ]);

    await bootBackground();
    await alarmsOnAlarm.emit({ name: SNAPSHOT_ALARM_NAME });

    const snapshots = localStore[SNAPSHOTS_STORAGE_KEY] as Snapshot[];
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].trigger).toBe('periodic');
  });

  it('opens the Side Panel when the extension action icon is clicked', async () => {
    await bootBackground();
    await actionOnClicked.emit({ id: 77, windowId: 3 });

    expect(sidePanelOpen).toHaveBeenCalledWith({ tabId: 77 });
  });
});
