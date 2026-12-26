import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addCurrentTabToSession,
  removeTabFromSession,
  saveAndCloseSession,
  saveSession,
  updateSessionWithCurrentWindow,
  updateTabInSession,
} from '../services/sessions/operations';
import { getSessions } from '../lib/storage';
import { SESSIONS_STORAGE_KEY, SETTINGS_STORAGE_KEY } from '../lib/constants';
import { DEFAULT_SETTINGS } from '../types/settings';
import type { Session, SessionWindow } from '../types/session';

describe('session operations service', () => {
  let localStore: Record<string, unknown>;
  let syncStore: Record<string, unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
    localStore = {};
    syncStore = {
      [SETTINGS_STORAGE_KEY]: structuredClone(DEFAULT_SETTINGS),
    };

    (chrome as any).tabGroups = {
      TAB_GROUP_ID_NONE: -1,
      get: vi.fn(),
      update: vi.fn(),
    };

    vi.mocked(chrome.storage.local.get).mockImplementation(async (keys?: any) => {
      if (typeof keys === 'string') {
        return { [keys]: localStore[keys] };
      }
      return { ...localStore };
    });

    vi.mocked(chrome.storage.local.set).mockImplementation(async (items: any) => {
      Object.assign(localStore, items);
    });

    vi.mocked(chrome.storage.sync.get).mockImplementation(async (keys?: any) => {
      if (typeof keys === 'string') {
        return { [keys]: syncStore[keys] };
      }
      return { ...syncStore };
    });
  });

  describe('saveSession', () => {
    it('defaults to settings.capture.defaultScope ("current") and persists immediately with fallback name', async () => {
      (chrome.windows.getCurrent as ReturnType<typeof vi.fn>).mockResolvedValue({
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 10,
            index: 0,
            url: 'https://github.com/org/repo',
            title: 'Repo',
            pinned: false,
            active: true,
            incognito: false,
            groupId: -1,
          },
          {
            id: 11,
            index: 1,
            url: 'https://github.com/org/repo/pulls',
            title: 'PRs',
            pinned: false,
            active: false,
            incognito: false,
            groupId: -1,
          },
        ],
      } as chrome.windows.Window);

      const onSaved = vi.fn();
      const saved = await saveSession({ onSaved });

      expect(chrome.windows.getCurrent).toHaveBeenCalledTimes(1);
      expect(chrome.windows.getAll).not.toHaveBeenCalled();
      expect(saved.tabCount).toBe(2);
      expect(saved.windowCount).toBe(1);
      expect(saved.name.length).toBeGreaterThan(0);
      expect(onSaved).toHaveBeenCalledWith(saved);

      const stored = localStore[SESSIONS_STORAGE_KEY] as Session[];
      expect(stored).toHaveLength(1);
      expect(stored[0].id).toBe(saved.id);
    });

    it('supports explicit scope: "all" override', async () => {
      (chrome.windows.getAll as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: 1,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [
            {
              id: 10,
              index: 0,
              url: 'https://a.example.com',
              title: 'A',
              pinned: false,
              active: true,
              incognito: false,
              groupId: -1,
            },
          ],
        },
        {
          id: 2,
          focused: false,
          incognito: false,
          state: 'normal',
          tabs: [
            {
              id: 20,
              index: 0,
              url: 'https://b.example.com',
              title: 'B',
              pinned: false,
              active: true,
              incognito: false,
              groupId: -1,
            },
          ],
        },
      ] as chrome.windows.Window[]);

      const saved = await saveSession({ scope: 'all', name: 'All Windows Work' });

      expect(chrome.windows.getAll).toHaveBeenCalledTimes(1);
      expect(saved.name).toBe('All Windows Work');
      expect(saved.windowCount).toBe(2);
      expect(saved.tabCount).toBe(2);
    });
  });

  describe('saveAndCloseSession', () => {
    it('persists before closing and creates a blank window when closing the last Chrome window', async () => {
      const callOrder: string[] = [];

      (chrome.windows.getCurrent as ReturnType<typeof vi.fn>).mockResolvedValue({
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 10,
            index: 0,
            url: 'https://example.com',
            title: 'Example',
            pinned: false,
            active: true,
            incognito: false,
            groupId: -1,
          },
        ],
      } as chrome.windows.Window);

      (chrome.windows.getAll as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: 1,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [{ id: 10, url: 'https://example.com', title: 'Example' }],
        },
      ] as chrome.windows.Window[]);

      vi.mocked(chrome.storage.local.set).mockImplementation(async (items: any) => {
        callOrder.push('storage.set');
        Object.assign(localStore, items);
      });

      vi.mocked(chrome.windows.create).mockImplementation(async () => {
        callOrder.push('windows.create');
        return { id: 99 } as chrome.windows.Window;
      });

      vi.mocked(chrome.windows.remove).mockImplementation(async () => {
        callOrder.push('windows.remove');
      });

      const saved = await saveAndCloseSession({ scope: 'current' });

      expect(saved.tabCount).toBe(1);
      expect(callOrder).toEqual(['storage.set', 'windows.create', 'windows.remove']);
      expect(chrome.windows.create).toHaveBeenCalledWith({});
      expect(chrome.windows.remove).toHaveBeenCalledWith(1);
    });

    it('does NOT create a blank window when another normal window remains open', async () => {
      (chrome.windows.getCurrent as ReturnType<typeof vi.fn>).mockResolvedValue({
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 10,
            index: 0,
            url: 'https://example.com',
            title: 'Example',
            pinned: false,
            active: true,
            incognito: false,
            groupId: -1,
          },
        ],
      } as chrome.windows.Window);

      (chrome.windows.getAll as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: 1,
          tabs: [{ id: 10 }],
        },
        {
          id: 2,
          tabs: [{ id: 20 }],
        },
      ] as chrome.windows.Window[]);

      await saveAndCloseSession({ scope: 'current' });

      expect(chrome.windows.create).not.toHaveBeenCalled();
      expect(chrome.windows.remove).toHaveBeenCalledWith(1);
    });

    it('does NOT close any window or tab if persistence fails', async () => {
      (chrome.windows.getCurrent as ReturnType<typeof vi.fn>).mockResolvedValue({
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 10,
            index: 0,
            url: 'https://example.com',
            title: 'Example',
            pinned: false,
            active: true,
            incognito: false,
            groupId: -1,
          },
        ],
      } as chrome.windows.Window);

      vi.mocked(chrome.storage.local.set).mockRejectedValue(new Error('Quota exceeded'));

      await expect(saveAndCloseSession({ scope: 'current' })).rejects.toThrow('Quota exceeded');
      expect(chrome.windows.create).not.toHaveBeenCalled();
      expect(chrome.windows.remove).not.toHaveBeenCalled();
      expect(chrome.tabs.remove).not.toHaveBeenCalled();
    });
  });

  describe('updateSessionWithCurrentWindow', () => {
    it('replaces windows/tabs and bumps updatedAt and counts', async () => {
      const existing: Session = {
        id: 'sess-1',
        name: 'Research',
        tags: ['work'],
        windows: [
          {
            id: 1,
            focused: true,
            incognito: false,
            state: 'normal',
            tabs: [
              {
                id: 1,
                index: 0,
                url: 'https://old.example.com',
                title: 'Old',
                pinned: false,
                active: true,
              },
            ],
          },
        ],
        tabCount: 1,
        windowCount: 1,
        createdAt: 1000,
        updatedAt: 1000,
      };
      localStore[SESSIONS_STORAGE_KEY] = [existing];

      (chrome.windows.getCurrent as ReturnType<typeof vi.fn>).mockResolvedValue({
        id: 5,
        focused: true,
        incognito: false,
        state: 'maximized',
        tabs: [
          {
            id: 50,
            index: 0,
            url: 'https://new1.example.com',
            title: 'New 1',
            pinned: true,
            active: false,
            incognito: false,
            groupId: -1,
          },
          {
            id: 51,
            index: 1,
            url: 'https://new2.example.com',
            title: 'New 2',
            pinned: false,
            active: true,
            incognito: false,
            groupId: -1,
          },
        ],
      } as chrome.windows.Window);

      const updated = await updateSessionWithCurrentWindow('sess-1');

      expect(updated.name).toBe('Research');
      expect(updated.tabCount).toBe(2);
      expect(updated.windowCount).toBe(1);
      expect(updated.updatedAt).toBeGreaterThan(1000);
      expect(updated.windows[0].tabs.map((t) => t.url)).toEqual([
        'https://new1.example.com',
        'https://new2.example.com',
      ]);
    });
  });

  describe('addCurrentTabToSession', () => {
    it('appends the active tab to the session and updates counts and updatedAt', async () => {
      const existing: Session = {
        id: 'sess-1',
        name: 'Reading List',
        tags: [],
        windows: [
          {
            id: 1,
            focused: true,
            incognito: false,
            state: 'normal',
            tabs: [
              {
                id: 1,
                index: 0,
                url: 'https://first.example.com',
                title: 'First',
                pinned: false,
                active: true,
              },
            ],
          },
        ],
        tabCount: 1,
        windowCount: 1,
        createdAt: 1000,
        updatedAt: 1000,
      };
      localStore[SESSIONS_STORAGE_KEY] = [existing];

      (chrome.tabs.query as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: 99,
          index: 3,
          url: 'https://second.example.com',
          title: 'Second',
          favIconUrl: 'https://second.example.com/favicon.ico',
          pinned: false,
          active: true,
          groupId: -1,
        } as chrome.tabs.Tab,
      ]);

      const updated = await addCurrentTabToSession('sess-1');

      expect(chrome.tabs.query).toHaveBeenCalledWith({ active: true, currentWindow: true });
      expect(updated.tabCount).toBe(2);
      expect(updated.windowCount).toBe(1);
      expect(updated.updatedAt).toBeGreaterThan(1000);
      expect(updated.windows[0].tabs).toHaveLength(2);
      expect(updated.windows[0].tabs[1]).toMatchObject({
        index: 1,
        url: 'https://second.example.com',
        title: 'Second',
      });
    });
  });

  describe('addCurrentTabToSession with incognito tabs', () => {
    const makeWindow = (url: string, incognito: boolean): SessionWindow => ({
      id: 1,
      focused: true,
      incognito,
      state: 'normal',
      tabs: [{ id: 1, index: 0, url, title: url, pinned: false, active: true }],
    });

    const storeSession = (...windows: SessionWindow[]) => {
      localStore[SESSIONS_STORAGE_KEY] = [
        {
          id: 'sess-1',
          name: 'Mixed',
          tags: [],
          windows,
          tabCount: windows.length,
          windowCount: windows.length,
          createdAt: 1000,
          updatedAt: 1000,
        } satisfies Session,
      ];
    };

    const setActiveTab = (url: string, incognito: boolean) => {
      (chrome.tabs.query as ReturnType<typeof vi.fn>).mockResolvedValue([
        { id: 99, windowId: 7, index: 0, url, title: 'Active', active: true, incognito, groupId: -1 },
      ]);
    };

    const allowIncognito = () => {
      syncStore[SETTINGS_STORAGE_KEY] = {
        ...structuredClone(DEFAULT_SETTINGS),
        privacy: { excludeUrls: [], saveIncognito: true },
      };
    };

    const layout = (session: Session) =>
      session.windows.map((w) => [w.incognito, w.tabs.map((t) => t.url)]);

    it('refuses an incognito tab while "Include Incognito Windows" is off', async () => {
      storeSession(makeWindow('https://regular.example.com', false));
      setActiveTab('https://private.example.com', true);

      await expect(addCurrentTabToSession('sess-1')).rejects.toThrow(/Include Incognito Windows/);
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('puts an allowed incognito tab in a private window of its own', async () => {
      allowIncognito();
      storeSession(makeWindow('https://regular.example.com', false));
      setActiveTab('https://private.example.com', true);

      const updated = await addCurrentTabToSession('sess-1');

      expect(layout(updated)).toEqual([
        [false, ['https://regular.example.com']],
        [true, ['https://private.example.com']],
      ]);
      expect(updated).toMatchObject({ tabCount: 2, windowCount: 2 });
      // Restore gives focus to one window only
      expect(updated.windows.map((w) => w.focused)).toEqual([true, false]);
    });

    it('reuses a saved private window, and keeps regular tabs out of it', async () => {
      allowIncognito();
      storeSession(
        makeWindow('https://private.example.com', true),
        makeWindow('https://regular.example.com', false)
      );

      setActiveTab('https://private-2.example.com', true);
      await addCurrentTabToSession('sess-1');
      setActiveTab('https://regular-2.example.com', false);
      const updated = await addCurrentTabToSession('sess-1');

      expect(layout(updated)).toEqual([
        [true, ['https://private.example.com', 'https://private-2.example.com']],
        [false, ['https://regular.example.com', 'https://regular-2.example.com']],
      ]);
    });
  });

  describe('addCurrentTabToSession with excluded URLs', () => {
    it.each([false, true])('refuses an excluded URL (incognito: %s)', async (incognito) => {
      syncStore[SETTINGS_STORAGE_KEY] = {
        ...structuredClone(DEFAULT_SETTINGS),
        privacy: { excludeUrls: ['*://*.bank.example/*'], saveIncognito: true },
      };
      localStore[SESSIONS_STORAGE_KEY] = [
        { id: 'sess-1', name: 'S', tags: [], windows: [], tabCount: 0, windowCount: 0, createdAt: 1, updatedAt: 1 },
      ];
      (chrome.tabs.query as ReturnType<typeof vi.fn>).mockResolvedValue([
        { id: 9, windowId: 7, url: 'https://my.bank.example/a', title: 'Bank', incognito, groupId: -1 },
      ]);

      await expect(addCurrentTabToSession('sess-1')).rejects.toThrow(/Excluded URLs/);
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });
  });

  describe('concurrent tab changes', () => {
    const makeTab = (id: number) => ({
      savedId: `tab-${id}`,
      id,
      index: id - 1,
      url: `https://${id}.example.com`,
      title: `Tab ${id}`,
      pinned: false,
      active: id === 1,
    });

    const storedTabs = () => (localStore[SESSIONS_STORAGE_KEY] as Session[])[0].windows[0].tabs;

    beforeEach(() => {
      localStore[SESSIONS_STORAGE_KEY] = [
        {
          id: 'sess-1',
          name: 'Busy',
          tags: [],
          windows: [
            {
              id: 1,
              focused: true,
              incognito: false,
              state: 'normal',
              tabs: [makeTab(1), makeTab(2), makeTab(3)],
            },
          ],
          tabCount: 3,
          windowCount: 1,
          createdAt: 1000,
          updatedAt: 1000,
        } satisfies Session,
      ];
    });

    it('keeps every change when adds, removals and edits overlap', async () => {
      (chrome.tabs.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce([{ ...makeTab(4), incognito: false, groupId: -1 }])
        .mockResolvedValueOnce([{ ...makeTab(5), incognito: false, groupId: -1 }]);

      await Promise.all([
        addCurrentTabToSession('sess-1'),
        updateTabInSession('sess-1', 0, 2, { title: 'Renamed' }),
        updateTabInSession('sess-1', 0, 2, { pinned: true }),
        removeTabFromSession('sess-1', 0, 0),
        addCurrentTabToSession('sess-1'),
      ]);

      expect(storedTabs().map((t) => [t.index, t.id, t.title, t.pinned])).toEqual([
        [0, 2, 'Tab 2', false],
        [1, 3, 'Renamed', true],
        [2, 4, 'Tab 4', false],
        [3, 5, 'Tab 5', false],
      ]);
    });

    it('removes the tabs that were asked for even when an earlier removal shifts them', async () => {
      await Promise.all([
        removeTabFromSession('sess-1', 0, 0),
        removeTabFromSession('sess-1', 0, 1),
      ]);
      expect(storedTabs().map((t) => t.id)).toEqual([3]);
    });

    it('removes the tab the caller was shown, not whichever is at that position now', async () => {
      const shown = makeTab(2);
      await removeTabFromSession('sess-1', 0, 0);
      await removeTabFromSession('sess-1', 0, 1, shown);
      expect(storedTabs().map((t) => t.id)).toEqual([3]);

      await expect(removeTabFromSession('sess-1', 0, 0, shown)).rejects.toThrow(/not found/i);
      expect(storedTabs().map((t) => t.id)).toEqual([3]);
    });

    it.each([
      ['after it navigated', 'https://navigated.example.com'],
      ['on the same page', 'https://9.example.com'],
    ])('a repeated removal spares the same browser tab added again %s', async (_when, url) => {
      const query = chrome.tabs.query as ReturnType<typeof vi.fn>;
      query.mockResolvedValueOnce([{ ...makeTab(9), incognito: false, groupId: -1 }]);
      await addCurrentTabToSession('sess-1');
      query.mockResolvedValueOnce([{ ...makeTab(9), url, incognito: false, groupId: -1 }]);
      await addCurrentTabToSession('sess-1');

      const shown = storedTabs()[3];
      const results = await Promise.allSettled([
        removeTabFromSession('sess-1', 0, 3, shown),
        removeTabFromSession('sess-1', 0, 3, shown),
      ]);

      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
      expect(storedTabs().map((t) => t.url)).toEqual([
        'https://1.example.com',
        'https://2.example.com',
        'https://3.example.com',
        url,
      ]);
    });
  });

  describe('Sessions stored before tabs had a savedId', () => {
    const copy = {
      id: 9,
      index: 0,
      url: 'https://copy.example.com',
      title: 'Copy',
      pinned: false,
      active: false,
    };

    const storedTabs = () => (localStore[SESSIONS_STORAGE_KEY] as Session[])[0].windows[0].tabs;

    beforeEach(() => {
      localStore[SESSIONS_STORAGE_KEY] = [
        {
          id: 'legacy',
          name: 'Legacy',
          tags: [],
          windows: [
            {
              id: 1,
              focused: true,
              incognito: false,
              state: 'normal',
              tabs: [copy, { ...copy, index: 1 }],
            },
          ],
          tabCount: 2,
          windowCount: 1,
          createdAt: 1000,
          updatedAt: 1000,
        } satisfies Session,
      ];
    });

    it('a repeated removal of the first of two identical copies spares the second', async () => {
      // Two pages load the list, then both remove the first copy
      const [pageA, pageB] = await Promise.all([getSessions(), getSessions()]);
      const second = pageA[0].windows[0].tabs[1];

      await removeTabFromSession('legacy', 0, 0, pageA[0].windows[0].tabs[0]);
      await expect(
        removeTabFromSession('legacy', 0, 0, pageB[0].windows[0].tabs[0])
      ).rejects.toThrow(/not found/i);

      expect(storedTabs()).toEqual([{ ...second, index: 0 }]);
    });

    it('does the same when the caller gives only positions', async () => {
      const results = await Promise.allSettled([
        removeTabFromSession('legacy', 0, 0),
        removeTabFromSession('legacy', 0, 0),
      ]);
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
      expect(storedTabs()).toHaveLength(1);
    });

    it('refuses a tab that was read without an ID', async () => {
      await expect(removeTabFromSession('legacy', 0, 0, copy)).rejects.toThrow(/not found/i);
      expect(storedTabs()).toHaveLength(2);
    });

    it('gives each tab a lasting ID once, without marking the Session as changed', async () => {
      const first = await getSessions();
      const ids = first[0].windows[0].tabs.map((tab) => tab.savedId);
      expect(new Set(ids).size).toBe(2);
      expect(ids).not.toContain(undefined);
      expect(first[0].updatedAt).toBe(1000);

      expect(await getSessions()).toEqual(first);
      expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
    });

    it('still lists Sessions when the IDs cannot be stored', async () => {
      vi.mocked(chrome.storage.local.set).mockRejectedValue(new Error('Quota exceeded'));
      await expect(getSessions()).resolves.toMatchObject([{ id: 'legacy', tabCount: 2 }]);
    });
  });

  describe('per-tab removal and editing', () => {
    const baseSession: Session = {
      id: 'sess-edit',
      name: 'Editable',
      tags: [],
      windows: [
        {
          id: 1,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [
            {
              id: 1,
              index: 0,
              url: 'https://one.example.com',
              title: 'One',
              pinned: false,
              active: true,
            },
            {
              id: 2,
              index: 1,
              url: 'https://two.example.com',
              title: 'Two',
              pinned: false,
              active: false,
            },
          ],
        },
      ],
      tabCount: 2,
      windowCount: 1,
      createdAt: 1000,
      updatedAt: 1000,
    };

    it('removes a tab, re-indexes remaining tabs, and updates counts & updatedAt', async () => {
      localStore[SESSIONS_STORAGE_KEY] = [structuredClone(baseSession)];

      const updated = await removeTabFromSession('sess-edit', 0, 0);

      expect(updated.tabCount).toBe(1);
      expect(updated.windowCount).toBe(1);
      expect(updated.updatedAt).toBeGreaterThan(1000);
      expect(updated.windows[0].tabs).toHaveLength(1);
      expect(updated.windows[0].tabs[0].url).toBe('https://two.example.com');
      expect(updated.windows[0].tabs[0].index).toBe(0);
    });

    it('prunes a window when its last tab is removed', async () => {
      const singleTabSession = structuredClone(baseSession);
      singleTabSession.windows[0].tabs = [singleTabSession.windows[0].tabs[0]];
      singleTabSession.tabCount = 1;
      localStore[SESSIONS_STORAGE_KEY] = [singleTabSession];

      const updated = await removeTabFromSession('sess-edit', 0, 0);

      expect(updated.tabCount).toBe(0);
      expect(updated.windowCount).toBe(0);
      expect(updated.windows).toEqual([]);
    });

    it('updates a tab title, url, and pinned state inside a session', async () => {
      localStore[SESSIONS_STORAGE_KEY] = [structuredClone(baseSession)];

      const updated = await updateTabInSession('sess-edit', 0, 1, {
        title: 'Two Renamed',
        url: 'https://two-updated.example.com',
        pinned: true,
      });

      expect(updated.updatedAt).toBeGreaterThan(1000);
      expect(updated.windows[0].tabs[1]).toMatchObject({
        title: 'Two Renamed',
        url: 'https://two-updated.example.com',
        pinned: true,
      });
    });

    it('rejects unsafe URL schemes when editing a tab URL', async () => {
      localStore[SESSIONS_STORAGE_KEY] = [structuredClone(baseSession)];

      await expect(
        updateTabInSession('sess-edit', 0, 0, { url: 'javascript:alert(1)' })
      ).rejects.toThrow(/unsafe url/i);
    });
  });
});
