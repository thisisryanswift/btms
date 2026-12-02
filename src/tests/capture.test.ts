import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAllWindows, captureWindows } from '../services/sessions/capture';

describe('capture service', () => {
  const tabGroupsGet = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    (chrome as any).tabGroups = {
      TAB_GROUP_ID_NONE: -1,
      get: tabGroupsGet,
      update: vi.fn(),
    };
  });

  describe('scope: current vs all', () => {
    it('captures only the current window when scope is "current" (default for captureWindows)', async () => {
      (chrome.windows.getCurrent as ReturnType<typeof vi.fn>).mockResolvedValue({
        id: 10,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 101,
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

      const captured = await captureWindows();

      expect(chrome.windows.getCurrent).toHaveBeenCalledWith({
        populate: true,
        windowTypes: ['normal'],
      });
      expect(chrome.windows.getAll).not.toHaveBeenCalled();
      expect(captured.windowCount).toBe(1);
      expect(captured.tabCount).toBe(1);
      expect(captured.windows[0].id).toBe(10);
      expect(captured.windows[0].tabs[0].url).toBe('https://example.com');
    });

    it('captures all normal windows when scope is "all" (and via captureAllWindows)', async () => {
      (chrome.windows.getAll as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: 1,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [
            {
              id: 11,
              index: 0,
              url: 'https://a.example.com',
              title: 'A',
              pinned: true,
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
          state: 'maximized',
          tabs: [
            {
              id: 21,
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

      const captured = await captureAllWindows();

      expect(chrome.windows.getAll).toHaveBeenCalledWith({
        populate: true,
        windowTypes: ['normal'],
      });
      expect(captured.windowCount).toBe(2);
      expect(captured.tabCount).toBe(2);
    });
  });

  describe('excludeUrls regex metacharacter escaping', () => {
    it('escapes regex metacharacters without throwing SyntaxError and matches wildcards accurately', async () => {
      (chrome.windows.getCurrent as ReturnType<typeof vi.fn>).mockResolvedValue({
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 1,
            index: 0,
            url: 'https://example.com/search?q=test&arr[0]=(foo)+bar',
            title: 'Excluded Query',
            pinned: false,
            active: true,
            incognito: false,
            groupId: -1,
          },
          {
            id: 2,
            index: 1,
            url: 'https://exampleXcom/page',
            title: 'Dot Must Not Match X',
            pinned: false,
            active: false,
            incognito: false,
            groupId: -1,
          },
          {
            id: 3,
            index: 2,
            url: 'https://secret.example.com/dashboard',
            title: 'Wildcard Excluded',
            pinned: false,
            active: false,
            incognito: false,
            groupId: -1,
          },
          {
            id: 4,
            index: 3,
            url: 'https://keep.org/docs',
            title: 'Kept Tab',
            pinned: false,
            active: false,
            incognito: false,
            groupId: -1,
          },
        ],
      } as chrome.windows.Window);

      const captured = await captureWindows({
        scope: 'current',
        excludeUrls: [
          'https://example.com/search?q=test&arr[0]=(foo)+bar',
          'https://secret.example.com/*',
          'unclosed[bracket(paren',
          '',
          '   ',
        ],
      });

      expect(captured.tabCount).toBe(2);
      expect(captured.windows[0].tabs.map((t) => t.url)).toEqual([
        'https://exampleXcom/page',
        'https://keep.org/docs',
      ]);
    });
  });

  describe('tabGroups.get caching', () => {
    it('caches chrome.tabGroups.get per groupId within a single capture call', async () => {
      tabGroupsGet.mockImplementation(async (groupId: number) => {
        if (groupId === 5) return { id: 5, title: 'Work', color: 'blue' };
        if (groupId === 6) throw new Error('Group gone');
        return { id: groupId, title: 'Other', color: 'grey' };
      });

      (chrome.windows.getCurrent as ReturnType<typeof vi.fn>).mockResolvedValue({
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 1,
            index: 0,
            url: 'https://a.com',
            title: 'A',
            pinned: false,
            active: true,
            incognito: false,
            groupId: 5,
          },
          {
            id: 2,
            index: 1,
            url: 'https://b.com',
            title: 'B',
            pinned: false,
            active: false,
            incognito: false,
            groupId: 5,
          },
          {
            id: 3,
            index: 2,
            url: 'https://c.com',
            title: 'C',
            pinned: false,
            active: false,
            incognito: false,
            groupId: 6,
          },
          {
            id: 4,
            index: 3,
            url: 'https://d.com',
            title: 'D',
            pinned: false,
            active: false,
            incognito: false,
            groupId: 6,
          },
        ],
      } as chrome.windows.Window);

      const captured = await captureWindows({ scope: 'current', includeGroups: true });

      expect(tabGroupsGet).toHaveBeenCalledTimes(2);
      expect(tabGroupsGet).toHaveBeenCalledWith(5);
      expect(tabGroupsGet).toHaveBeenCalledWith(6);

      const tabs = captured.windows[0].tabs;
      expect(tabs[0].groupTitle).toBe('Work');
      expect(tabs[0].groupColor).toBe('blue');
      expect(tabs[1].groupTitle).toBe('Work');
      expect(tabs[1].groupColor).toBe('blue');
      expect(tabs[2].groupId).toBe(6);
      expect(tabs[2].groupTitle).toBeUndefined();
      expect(tabs[3].groupId).toBe(6);
      expect(tabs[3].groupTitle).toBeUndefined();
    });
  });

  describe('incognito filtering', () => {
    it('excludes incognito windows when excludeIncognito is true', async () => {
      (chrome.windows.getAll as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: 1,
          focused: true,
          incognito: true,
          state: 'normal',
          tabs: [
            {
              id: 1,
              index: 0,
              url: 'https://private.example.com',
              title: 'Private',
              pinned: false,
              active: true,
              incognito: true,
              groupId: -1,
            },
          ],
        },
      ] as chrome.windows.Window[]);

      const captured = await captureAllWindows({ excludeIncognito: true });
      expect(captured.windowCount).toBe(0);
      expect(captured.tabCount).toBe(0);
    });
  });
});
