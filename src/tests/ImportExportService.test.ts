import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportExportService } from '../services/ImportExportService';
import { SESSIONS_STORAGE_KEY } from '../lib/constants';
import type { Session } from '../types/session';

describe('ImportExportService', () => {
  let localStore: Record<string, unknown>;
  let service: ImportExportService;

  beforeEach(() => {
    vi.clearAllMocks();
    localStore = {};
    service = ImportExportService.getInstance();

    vi.mocked(chrome.storage.local.get).mockImplementation(async (keys?: any) => {
      if (typeof keys === 'string') {
        return { [keys]: localStore[keys] };
      }
      return { ...localStore };
    });

    vi.mocked(chrome.storage.local.set).mockImplementation(async (items: any) => {
      Object.assign(localStore, items);
    });
  });

  describe('URL scheme allowlist', () => {
    it.each([
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'chrome://settings',
      'not-a-valid-url',
    ])('rejects unsafe or invalid URL: %s', async (badUrl) => {
      const payload = JSON.stringify({
        version: '1.0.0',
        sessions: [
          {
            name: 'Unsafe Session',
            windows: [
              {
                id: 1,
                tabs: [{ id: 1, index: 0, url: badUrl, title: 'Bad' }],
              },
            ],
          },
        ],
      });

      await expect(service.importSessions(payload)).rejects.toThrow(/Invalid import data/i);
    });

    it('accepts http:, https:, and chrome-extension: URLs', async () => {
      const payload = JSON.stringify({
        version: '1.0.0',
        sessions: [
          {
            name: 'Safe Session',
            windows: [
              {
                id: 1,
                tabs: [
                  { id: 1, index: 0, url: 'http://example.com', title: 'HTTP' },
                  { id: 2, index: 1, url: 'https://example.org', title: 'HTTPS' },
                  {
                    id: 3,
                    index: 2,
                    url: 'chrome-extension://abcdefghijklmnop/options.html',
                    title: 'Ext',
                  },
                ],
              },
            ],
          },
        ],
      });

      const result = await service.importSessions(payload);
      expect(result.imported).toBe(1);
      expect(result.errors).toEqual([]);
    });
  });

  describe('null-safe validation', () => {
    it('rejects null root, null session, null window, and null tab entries without TypeError', async () => {
      const payloads = [
        'null',
        JSON.stringify({ sessions: [null] }),
        JSON.stringify({ sessions: [{ name: 'A', windows: [null] }] }),
        JSON.stringify({
          sessions: [{ name: 'A', windows: [{ id: 1, tabs: [null] }] }],
        }),
        JSON.stringify({
          sessions: [{ name: '   ', windows: [{ id: 1, tabs: [{ url: 'https://a.com' }] }] }],
        }),
      ];

      for (const payload of payloads) {
        await expect(service.importSessions(payload)).rejects.toThrow(/Invalid import data/i);
      }
    });
  });

  describe('sanitization and count recomputation', () => {
    it('recomputes tabCount/windowCount and strips unknown/extra fields instead of raw spread', async () => {
      const payload = JSON.stringify({
        version: '1.0.0',
        sessions: [
          {
            name: '  Clean Session  ',
            summary: 'Summary text',
            tags: ['work', 123, '', '  research  '],
            tabCount: 999,
            windowCount: 42,
            exported: true,
            injectedExtra: 'should-be-stripped',
            windows: [
              {
                id: 1,
                focused: 'yes',
                incognito: false,
                state: 'bogus-state',
                extraWinProp: 'strip-me',
                tabs: [
                  {
                    id: 10,
                    index: 99,
                    url: 'https://example.com',
                    title: 'Example',
                    favicon: 'javascript:alert(1)',
                    pinned: true,
                    active: true,
                    extraTabProp: 'strip-me',
                  },
                ],
              },
            ],
          },
        ],
      });

      const result = await service.importSessions(payload);
      expect(result.imported).toBe(1);

      const stored = localStore[SESSIONS_STORAGE_KEY] as Session[];
      expect(stored).toHaveLength(1);
      const imported = stored[0];

      expect(imported.name).toBe('Clean Session');
      expect(imported.tabCount).toBe(1);
      expect(imported.windowCount).toBe(1);
      expect(imported.tags).toEqual(['work', 'research']);
      expect((imported as any).exported).toBeUndefined();
      expect((imported as any).injectedExtra).toBeUndefined();

      const win = imported.windows[0];
      expect(win.state).toBe('normal');
      expect(win.focused).toBe(false);
      expect((win as any).extraWinProp).toBeUndefined();

      const tab = win.tabs[0];
      expect(tab.index).toBe(0);
      expect(tab.favicon).toBeUndefined();
      expect((tab as any).extraTabProp).toBeUndefined();
    });
  });

  describe('intra-batch deduplication', () => {
    it('deduplicates identical sessions within the same import batch', async () => {
      const sessionObj = {
        name: 'Duplicate Batch',
        windows: [
          {
            id: 1,
            tabs: [{ id: 1, index: 0, url: 'https://example.com', title: 'Example' }],
          },
        ],
      };

      const payload = JSON.stringify({
        version: '1.0.0',
        sessions: [sessionObj, sessionObj],
      });

      const result = await service.importSessions(payload);
      expect(result.imported).toBe(1);
      expect(result.duplicates).toBe(1);

      const stored = localStore[SESSIONS_STORAGE_KEY] as Session[];
      expect(stored).toHaveLength(1);
    });
  });

  describe('duplicate detection by URL', () => {
    const importWindows = (...windows: string[][]) =>
      service.importSessions(
        JSON.stringify({
          sessions: [
            { name: 'Research', windows: windows.map((urls) => ({ tabs: urls.map((url) => ({ url })) })) },
          ],
        })
      );

    it('imports a different session that shares its name and tab count', async () => {
      await importWindows(['https://a.com/', 'https://b.com/']);

      expect(await importWindows(['https://c.com/', 'https://d.com/'])).toMatchObject({ imported: 1, duplicates: 0 });
      expect(await importWindows(['https://b.com/', 'https://a.com/'])).toMatchObject({ imported: 1, duplicates: 0 });
      expect(await importWindows(['https://a.com/', 'https://b.com/'])).toMatchObject({ imported: 0, duplicates: 1 });
    });
  });

  it('keeps a window private when its incognito flag has the wrong type', async () => {
    await service.importSessions(
      JSON.stringify({
        sessions: [{ name: 'Private', windows: [{ incognito: 'true', tabs: [{ url: 'https://a.com/' }] }] }],
      })
    );
    expect((localStore[SESSIONS_STORAGE_KEY] as Session[])[0].windows[0].incognito).toBe(true);
  });

  it('does not drop a session saved while an import is running', async () => {
    vi.mocked(chrome.storage.local.get).mockImplementation(async (key: any) =>
      structuredClone({ [key]: localStore[key] })
    );
    const session = (name: string) => ({ name, windows: [{ tabs: [{ url: 'https://a.com/' }] }] });
    await Promise.all(
      ['One', 'Two'].map((name) => service.importSessions(JSON.stringify({ sessions: [session(name)] })))
    );
    expect((localStore[SESSIONS_STORAGE_KEY] as Session[]).map((s) => s.name).sort()).toEqual(['One', 'Two']);
  });
});
