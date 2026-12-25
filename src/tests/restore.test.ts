import { beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreSession } from '../services/sessions/restore';
import { SETTINGS_STORAGE_KEY } from '../lib/constants';
import { DEFAULT_SETTINGS } from '../types/settings';
import type { Session, SessionWindow } from '../types/session';

describe('restore service', () => {
  const tabsGroup = vi.fn();
  const tabsDiscard = vi.fn();
  const tabGroupsUpdate = vi.fn();
  type UpdateListener = (tabId: number, change: { url?: string }) => void;
  const tabsGet = vi.fn();
  const isAllowedIncognitoAccess = vi.fn();
  const updateListeners = new Set<UpdateListener>();
  let nextTabId: number;
  let nextWindowId: number;

  const sampleSession: Session = {
    id: 'sess-restore-1',
    name: 'Dev Context',
    tags: ['dev'],
    windows: [
      {
        id: 1,
        focused: true,
        incognito: false,
        state: 'maximized',
        tabs: [
          {
            id: 1,
            index: 0,
            url: 'https://mail.example.com',
            title: 'Mail',
            pinned: true,
            active: false,
          },
          {
            id: 2,
            index: 1,
            url: 'https://github.com/org/repo',
            title: 'Repo',
            pinned: false,
            active: true,
            groupId: 42,
            groupTitle: 'Code',
            groupColor: 'blue',
          },
          {
            id: 3,
            index: 2,
            url: 'https://docs.example.com',
            title: 'Docs',
            pinned: false,
            active: false,
            groupId: 42,
            groupTitle: 'Code',
            groupColor: 'blue',
          },
        ],
      },
    ],
    tabCount: 3,
    windowCount: 1,
    createdAt: 1000,
    updatedAt: 1000,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    nextTabId = 500;
    nextWindowId = 100;

    (chrome.storage.sync.get as ReturnType<typeof vi.fn>).mockResolvedValue({
      [SETTINGS_STORAGE_KEY]: structuredClone(DEFAULT_SETTINGS),
    });

    (chrome.tabs as any).group = tabsGroup;
    (chrome.tabs as any).discard = tabsDiscard;
    // By default tabs have already reached their URL when asked
    (chrome.tabs as any).get = tabsGet;
    (chrome.tabs as any).onUpdated = {
      addListener: (fn: UpdateListener) => updateListeners.add(fn),
      removeListener: (fn: UpdateListener) => updateListeners.delete(fn),
    };
    (chrome as any).extension = { isAllowedIncognitoAccess };
    updateListeners.clear();
    tabsGet.mockReset().mockResolvedValue({ url: 'https://committed.example.com/' });
    isAllowedIncognitoAccess.mockReset().mockResolvedValue(true);
    (chrome as any).tabGroups = {
      TAB_GROUP_ID_NONE: -1,
      get: vi.fn(),
      update: tabGroupsUpdate,
    };

    vi.mocked(chrome.windows.create).mockImplementation(async (createData: any) => {
      const winId = nextWindowId++;
      const firstTabId = nextTabId++;
      return {
        id: winId,
        focused: createData?.focused ?? true,
        state: createData?.state ?? 'normal',
        tabs: [
          {
            id: firstTabId,
            windowId: winId,
            url: typeof createData?.url === 'string' ? createData.url : 'chrome://newtab/',
            active: true,
          },
        ],
      } as chrome.windows.Window;
    });

    vi.mocked(chrome.tabs.create).mockImplementation(async (createProps: any) => {
      const id = nextTabId++;
      return {
        id,
        windowId: createProps.windowId,
        url: createProps.url,
        pinned: Boolean(createProps.pinned),
        active: Boolean(createProps.active),
      } as chrome.tabs.Tab;
    });

    vi.mocked(chrome.tabs.update).mockImplementation(async (tabId: any, props: any) => {
      return { id: tabId, ...props } as chrome.tabs.Tab;
    });

    tabsGroup.mockResolvedValue(77);
    tabsDiscard.mockResolvedValue(undefined);
    tabGroupsUpdate.mockResolvedValue({ id: 77, title: 'Code', color: 'blue' });
  });

  it('restores in a new window by default without orphan newtab, never passes discarded:true, restores pinned/active/groups, and discards non-active tabs when lazyLoad is true', async () => {
    const result = await restoreSession(sampleSession);

    expect(result.restoredWindowIds).toEqual([100]);
    expect(result.restoredTabCount).toBe(3);

    // Creates window directly with first tab URL (no orphan chrome://newtab)
    expect(chrome.windows.create).toHaveBeenCalledWith({
      url: 'https://mail.example.com',
      focused: true,
      state: 'maximized',
    });

    // First tab (id 500) was pinned -> updated to pinned: true
    expect(chrome.tabs.update).toHaveBeenCalledWith(500, { pinned: true });

    // Remaining tabs created via chrome.tabs.create WITHOUT `discarded` property
    expect(chrome.tabs.create).toHaveBeenCalledTimes(2);
    for (const call of vi.mocked(chrome.tabs.create).mock.calls) {
      expect(call[0]).not.toHaveProperty('discarded');
    }
    expect(chrome.tabs.create).toHaveBeenNthCalledWith(1, {
      windowId: 100,
      url: 'https://github.com/org/repo',
      active: false,
      pinned: false,
    });
    expect(chrome.tabs.create).toHaveBeenNthCalledWith(2, {
      windowId: 100,
      url: 'https://docs.example.com',
      active: false,
      pinned: false,
    });

    // Active tab (index 1 -> tabId 501) is activated
    expect(chrome.tabs.update).toHaveBeenCalledWith(501, { active: true });

    // Tab group restored with tabs [501, 502] and updated with title & color
    expect(tabsGroup).toHaveBeenCalledWith({
      tabIds: [501, 502],
      createProperties: { windowId: 100 },
    });
    expect(tabGroupsUpdate).toHaveBeenCalledWith(77, {
      title: 'Code',
      color: 'blue',
    });

    // Lazy Restore discards non-active tabs (500, 502) and NOT the active tab (501)
    expect(tabsDiscard).toHaveBeenCalledWith(500);
    expect(tabsDiscard).toHaveBeenCalledWith(502);
    expect(tabsDiscard).not.toHaveBeenCalledWith(501);
  });

  it('appends tabs to the current window when target is "current-window"', async () => {
    (chrome.windows.getCurrent as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 42,
      focused: true,
      state: 'normal',
    } as chrome.windows.Window);

    const result = await restoreSession(sampleSession, {
      target: 'current-window',
      lazyLoad: false,
      restoreTabGroups: true,
    });

    expect(chrome.windows.create).not.toHaveBeenCalled();
    expect(result.restoredWindowIds).toEqual([42]);
    expect(result.restoredTabCount).toBe(3);

    expect(chrome.tabs.create).toHaveBeenCalledTimes(3);
    expect(chrome.tabs.create).toHaveBeenNthCalledWith(1, {
      windowId: 42,
      url: 'https://mail.example.com',
      active: false,
      pinned: true,
    });

    // Tab group restored in current window (tabs 501, 502)
    expect(tabsGroup).toHaveBeenCalledWith({
      tabIds: [501, 502],
      createProperties: { windowId: 42 },
    });

    // lazyLoad is false -> no discards
    expect(tabsDiscard).not.toHaveBeenCalled();
  });

  it('skips tab group restoration when restoreTabGroups is false', async () => {
    await restoreSession(sampleSession, {
      target: 'new-window',
      lazyLoad: false,
      restoreTabGroups: false,
    });

    expect(tabsGroup).not.toHaveBeenCalled();
    expect(tabGroupsUpdate).not.toHaveBeenCalled();
    expect(tabsDiscard).not.toHaveBeenCalled();
  });

  const win = (overrides: Partial<SessionWindow> = {}, urls = ['https://a.com/', 'https://b.com/']): SessionWindow => ({
    id: 1, focused: false, incognito: false, state: 'normal',
    tabs: urls.map((url, index) => ({ id: index, index, url, title: url, pinned: false, active: index === 0 })),
    ...overrides,
  });
  const sessionOf = (...windows: SessionWindow[]): Session => ({
    ...sampleSession, windows, windowCount: windows.length, tabCount: windows.flatMap((w) => w.tabs).length,
  });
  const createdWindows = () => vi.mocked(chrome.windows.create).mock.calls.map(([data]) => data as any);

  describe('window states', () => {
    beforeEach(() => {
      // Same rule Chromium applies in windows.create
      const create = vi.mocked(chrome.windows.create).getMockImplementation()!;
      vi.mocked(chrome.windows.create).mockImplementation((async (data: any) => {
        if (
          (data.state === 'minimized' && data.focused === true) ||
          ((data.state === 'maximized' || data.state === 'fullscreen') && data.focused === false)
        ) {
          throw new Error('Invalid value for state');
        }
        return (create as any)(data);
      }) as any);
    });

    it.each([
      ['maximized', false], ['fullscreen', false], ['minimized', true], ['normal', false], ['normal', true],
    ] as const)('restores a %s window saved with focused=%s', async (state, focused) => {
      const result = await restoreSession(sessionOf(win({ state, focused })));
      expect(result.restoredTabCount).toBe(2);
      expect(createdWindows()[0]).toMatchObject({ state });
    });

    it('gives focus back to the window that had it', async () => {
      await restoreSession(sessionOf(win({ focused: true, state: 'maximized' }), win({ state: 'maximized' })));
      expect(chrome.windows.update).toHaveBeenCalledWith(100, { focused: true });
    });

    it('restores the remaining windows when one fails, then reports the failure', async () => {
      vi.mocked(chrome.windows.create).mockRejectedValueOnce(new Error('bad url'));
      await expect(restoreSession(sessionOf(win(), win()))).rejects.toThrow('Failed to restore 1 of 2 windows');
      expect(chrome.windows.create).toHaveBeenCalledTimes(2);
    });
  });

  describe('Lazy Restore', () => {
    it('discards tabs only once their URL is committed', async () => {
      tabsGet.mockResolvedValue({ url: '' });
      const done = restoreSession(sessionOf(win()));
      await vi.waitFor(() => expect(tabsGet).toHaveBeenCalledWith(501));
      await Promise.resolve();
      expect(tabsDiscard).not.toHaveBeenCalled();

      for (const listener of [...updateListeners]) listener(501, { url: 'https://b.com/' });
      await done;
      expect(tabsDiscard.mock.calls).toEqual([[501]]);
      expect(updateListeners.size).toBe(0);
    });

    it('leaves tabs that never commit loaded and removes its listener', async () => {
      vi.useFakeTimers();
      try {
        tabsGet.mockResolvedValue({ url: '' });
        const done = restoreSession(sessionOf(win()));
        await vi.advanceTimersByTimeAsync(60_000);
        await done;
        expect(tabsDiscard).not.toHaveBeenCalled();
        expect(updateListeners.size).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('private windows', () => {
    beforeEach(() => {
      const create = vi.mocked(chrome.windows.create).getMockImplementation()!;
      vi.mocked(chrome.windows.create).mockImplementation((async (data: any) => {
        if (!Array.isArray(data.url)) return (create as any)(data);
        return {
          id: nextWindowId++,
          incognito: data.incognito,
          tabs: data.url.map((pendingUrl: string) => ({ id: nextTabId++, url: '', pendingUrl })),
        };
      }) as any);
      vi.mocked(chrome.windows.getCurrent as any).mockResolvedValue({ id: 42 });
    });

    it.each(['new-window', 'current-window'] as const)('reopens them as private windows (%s)', async (target) => {
      const result = await restoreSession(sessionOf(win({ incognito: true })), { target });
      expect(createdWindows()).toEqual([
        expect.objectContaining({ incognito: true, url: ['https://a.com/', 'https://b.com/'] }),
      ]);
      // tabs.create moves some URLs from a private window to a regular one
      expect(chrome.tabs.create).not.toHaveBeenCalled();
      expect(result.restoredTabCount).toBe(2);
    });

    it.each(['new-window', 'current-window'] as const)(
      'opens nothing for them without incognito access, but restores the rest (%s)',
      async (target) => {
        isAllowedIncognitoAccess.mockResolvedValue(false);
        const session = sessionOf(win({ incognito: true }, ['https://private.com/']), win({}, ['https://public.com/']));
        await expect(restoreSession(session, { target })).rejects.toThrow(/Failed to restore 1 of 2 windows.*Incognito/);

        const opened = JSON.stringify([createdWindows(), vi.mocked(chrome.tabs.create).mock.calls]);
        expect(opened).toContain('https://public.com/');
        expect(opened).not.toContain('https://private.com/');
      }
    );

    it('keeps pins and tab groups on the right tabs when Chrome drops a URL', async () => {
      const privateWindow = win({ incognito: true }, ['chrome://settings/', 'https://a.com', 'https://b.com']);
      privateWindow.tabs[1].pinned = true;
      Object.assign(privateWindow.tabs[2], { groupId: 5, groupTitle: 'G', groupColor: 'red' });
      vi.mocked(chrome.windows.create).mockResolvedValue({
        id: 100,
        tabs: [{ id: 500, pendingUrl: 'https://a.com/' }, { id: 501, pendingUrl: 'https://b.com/' }],
      } as any);

      await restoreSession(sessionOf(privateWindow));
      expect(chrome.tabs.update).toHaveBeenCalledWith(500, { pinned: true });
      expect(tabsGroup).toHaveBeenCalledWith({ tabIds: [501], createProperties: { windowId: 100 } });
    });
  });
});
