import { beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreSession } from '../services/sessions/restore';
import { SETTINGS_STORAGE_KEY } from '../lib/constants';
import { DEFAULT_SETTINGS } from '../types/settings';
import type { Session } from '../types/session';

describe('restore service', () => {
  const tabsGroup = vi.fn();
  const tabsDiscard = vi.fn();
  const tabGroupsUpdate = vi.fn();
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
});
