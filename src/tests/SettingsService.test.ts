import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SettingsService } from '../services/SettingsService';
import { DEFAULT_SETTINGS } from '../types/settings';
import { SETTINGS_STORAGE_KEY } from '../lib/constants';

describe('SettingsService', () => {
  let syncStore: Record<string, unknown>;
  let service: SettingsService;

  beforeEach(() => {
    vi.clearAllMocks();
    syncStore = {};

    // Reset singleton for clean tests
    (SettingsService as any).instance = undefined;
    service = SettingsService.getInstance();

    vi.mocked(chrome.storage.sync.get).mockImplementation(async (keys?: any) => {
      if (typeof keys === 'string') {
        return keys in syncStore ? { [keys]: syncStore[keys] } : {};
      }
      return { ...syncStore };
    });

    vi.mocked(chrome.storage.sync.set).mockImplementation(async (items: Record<string, unknown>) => {
      Object.assign(syncStore, items);
    });
  });

  describe('DEFAULT_SETTINGS schema', () => {
    it('exposes only the 6 wired settings sections with zero dead fields', () => {
      expect(Object.keys(DEFAULT_SETTINGS).sort()).toEqual([
        'ai',
        'appearance',
        'capture',
        'privacy',
        'restore',
        'snapshots',
      ]);

      expect(Object.keys(DEFAULT_SETTINGS.appearance)).toEqual(['theme']);
      expect(Object.keys(DEFAULT_SETTINGS.capture)).toEqual(['defaultScope']);
      expect(Object.keys(DEFAULT_SETTINGS.restore).sort()).toEqual([
        'lazyLoad',
        'restoreTabGroups',
      ]);
      expect(Object.keys(DEFAULT_SETTINGS.ai).sort()).toEqual([
        'autoEnrich',
        'localEndpoint',
        'provider',
      ]);
      expect(Object.keys(DEFAULT_SETTINGS.ai.localEndpoint).sort()).toEqual([
        'apiKey',
        'baseUrl',
        'model',
      ]);
      expect(Object.keys(DEFAULT_SETTINGS.snapshots).sort()).toEqual([
        'enabled',
        'intervalMinutes',
        'maxSnapshots',
      ]);
      expect(Object.keys(DEFAULT_SETTINGS.privacy).sort()).toEqual([
        'excludeUrls',
        'saveIncognito',
      ]);
    });
  });

  describe('getSettings & cloning', () => {
    it('deep-merges partial stored settings with defaults and drops unknown legacy keys', async () => {
      syncStore[SETTINGS_STORAGE_KEY] = {
        appearance: { theme: 'dark', language: 'en' },
        ai: {
          provider: 'local',
          localEndpoint: { baseUrl: 'http://localhost:1234/v1' },
        },
        autoSave: { enabled: true }, // legacy dead section
      };

      const settings = await service.getSettings();

      expect(settings.appearance).toEqual({ theme: 'dark' });
      expect(settings.ai).toEqual({
        provider: 'local',
        autoEnrich: DEFAULT_SETTINGS.ai.autoEnrich,
        localEndpoint: {
          baseUrl: 'http://localhost:1234/v1',
          model: DEFAULT_SETTINGS.ai.localEndpoint.model,
          apiKey: DEFAULT_SETTINGS.ai.localEndpoint.apiKey,
        },
      });
      expect((settings as any).autoSave).toBeUndefined();
      expect((settings.appearance as any).language).toBeUndefined();
    });

    it('loads a full v0.1 settings object: keeps what still exists, ignores everything removed', async () => {
      syncStore[SETTINGS_STORAGE_KEY] = {
        appearance: { theme: 'dark', language: 'en' },
        ai: { autoNaming: true, summaries: true, tags: true, provider: 'openai' },
        autoSave: { enabled: true, intervalMinutes: 30, maxSessions: 10, saveOnStartup: true },
        session: { retentionDays: 30, cleanupEnabled: true, lazyLoadTabs: false },
        ui: { showTabCount: true, showWindowCount: true, compactView: false },
        privacy: { saveIncognito: true, trackStats: true, excludeUrls: ['*://intranet/*'] },
      };

      const expected = {
        ...DEFAULT_SETTINGS,
        appearance: { theme: 'dark' },
        privacy: { saveIncognito: true, excludeUrls: ['*://intranet/*'] },
      };
      await expect(service.getSettings()).resolves.toEqual(expected);

      // The next save drops the leftovers from storage
      await service.updateSettings({});
      expect(syncStore[SETTINGS_STORAGE_KEY]).toEqual(expected);
    });

    it('replaces stored choices that no longer exist with the default', async () => {
      syncStore[SETTINGS_STORAGE_KEY] = {
        appearance: { theme: 'sepia' },
        capture: { defaultScope: 'tab' },
        ai: { provider: 'openai', autoEnrich: false },
      };

      const settings = await service.getSettings();
      expect(settings.appearance.theme).toBe(DEFAULT_SETTINGS.appearance.theme);
      expect(settings.capture.defaultScope).toBe(DEFAULT_SETTINGS.capture.defaultScope);
      expect(settings.ai).toEqual({ ...DEFAULT_SETTINGS.ai, autoEnrich: false });
    });

    it('returns a fresh clone of DEFAULT_SETTINGS on storage failure', async () => {
      vi.mocked(chrome.storage.sync.get).mockRejectedValueOnce(new Error('Storage error'));

      const fallback = await service.getSettings();
      expect(fallback).toEqual(DEFAULT_SETTINGS);
      expect(fallback).not.toBe(DEFAULT_SETTINGS);

      // Mutating returned fallback must not mutate DEFAULT_SETTINGS
      fallback.appearance.theme = 'dark';
      fallback.privacy.excludeUrls.push('https://secret.local/*');
      fallback.ai.localEndpoint.model = 'llama3';

      expect(DEFAULT_SETTINGS.appearance.theme).toBe('system');
      expect(DEFAULT_SETTINGS.privacy.excludeUrls).toEqual([]);
      expect(DEFAULT_SETTINGS.ai.localEndpoint.model).toBe('');
    });
  });

  describe('resetSettings & cloning', () => {
    it('writes and returns a cloned copy of DEFAULT_SETTINGS', async () => {
      const reset = await service.resetSettings();

      expect(reset).toEqual(DEFAULT_SETTINGS);
      expect(reset).not.toBe(DEFAULT_SETTINGS);

      reset.privacy.excludeUrls.push('https://mutated.example/*');
      reset.snapshots.maxSnapshots = 999;

      expect(DEFAULT_SETTINGS.privacy.excludeUrls).toEqual([]);
      expect(DEFAULT_SETTINGS.snapshots.maxSnapshots).toBe(20);
    });
  });

  describe('updateSettings & prototype pollution protection', () => {
    it('deep-merges nested partial updates and persists to chrome.storage.sync', async () => {
      const updated = await service.updateSettings({
        ai: {
          provider: 'local',
          localEndpoint: { model: 'qwen2.5:7b' },
        },
        restore: { lazyLoad: false },
      });

      expect(updated.ai.provider).toBe('local');
      expect(updated.ai.autoEnrich).toBe(DEFAULT_SETTINGS.ai.autoEnrich);
      expect(updated.ai.localEndpoint.model).toBe('qwen2.5:7b');
      expect(updated.ai.localEndpoint.baseUrl).toBe(DEFAULT_SETTINGS.ai.localEndpoint.baseUrl);
      expect(updated.restore.lazyLoad).toBe(false);
      expect(updated.restore.restoreTabGroups).toBe(DEFAULT_SETTINGS.restore.restoreTabGroups);
      expect(syncStore[SETTINGS_STORAGE_KEY]).toEqual(updated);
    });

    it('strips __proto__, constructor, and prototype keys during deepMerge', async () => {
      const malicious = JSON.parse(
        '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"appearance":{"theme":"dark","__proto__":{"nestedPolluted":true}}}'
      );

      const result = await service.updateSettings(malicious);

      expect(result.appearance.theme).toBe('dark');
      expect(({} as any).polluted).toBeUndefined();
      expect(({} as any).nestedPolluted).toBeUndefined();
    });
  });

  describe('importSettings validation', () => {
    it('imports valid partial or full settings JSON', async () => {
      const json = JSON.stringify({
        appearance: { theme: 'dark' },
        capture: { defaultScope: 'all' },
        snapshots: { enabled: false, intervalMinutes: 30, maxSnapshots: 15 },
      });

      const imported = await service.importSettings(json);

      expect(imported.appearance.theme).toBe('dark');
      expect(imported.capture.defaultScope).toBe('all');
      expect(imported.snapshots).toEqual({
        enabled: false,
        intervalMinutes: 30,
        maxSnapshots: 15,
      });
    });

    it('rejects payloads containing __proto__, constructor, or prototype keys', async () => {
      const payloads = [
        '{"__proto__":{"polluted":true},"appearance":{"theme":"dark"}}',
        '{"appearance":{"theme":"dark","constructor":{"prototype":{"polluted":true}}}}',
        '{"ai":{"localEndpoint":{"prototype":{"polluted":true}}}}',
      ];

      for (const payload of payloads) {
        await expect(service.importSettings(payload)).rejects.toThrow();
      }
      expect(({} as any).polluted).toBeUndefined();
    });

    it('rejects non-object, empty/unknown, malformed JSON, and invalid field payloads', async () => {
      const invalidPayloads = [
        'not json',
        'null',
        '[]',
        '"string"',
        '123',
        '{}',
        '{"unknownSection":{"foo":"bar"}}',
        '{"appearance":{"theme":"neon"}}',
        '{"capture":{"defaultScope":"tab"}}',
        '{"ai":{"provider":"openai"}}',
        '{"snapshots":{"intervalMinutes":-5}}',
        '{"snapshots":{"maxSnapshots":0}}',
        '{"privacy":{"excludeUrls":[123]}}',
        '{"restore":{"lazyLoad":"yes"}}',
      ];

      for (const payload of invalidPayloads) {
        await expect(service.importSettings(payload)).rejects.toThrow();
      }
    });
  });

  describe('onSettingsChanged', () => {
    it('subscribes to sync changes for btms_settings and returns an unsubscribe function', () => {
      const callback = vi.fn();
      const unsubscribe = service.onSettingsChanged(callback);

      expect(typeof unsubscribe).toBe('function');
      expect(chrome.storage.onChanged.addListener).toHaveBeenCalledTimes(1);

      const registeredListener = vi.mocked(chrome.storage.onChanged.addListener).mock.calls[0][0];

      // Ignores local area changes
      registeredListener(
        { [SETTINGS_STORAGE_KEY]: { newValue: { appearance: { theme: 'dark' } } } },
        'local'
      );
      expect(callback).not.toHaveBeenCalled();

      // Ignores unrelated sync keys
      registeredListener({ other_key: { newValue: 123 } }, 'sync');
      expect(callback).not.toHaveBeenCalled();

      // Fires callback with merged settings for sync btms_settings changes
      registeredListener(
        { [SETTINGS_STORAGE_KEY]: { newValue: { appearance: { theme: 'dark' } } } },
        'sync'
      );
      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback.mock.calls[0][0].appearance.theme).toBe('dark');
      expect(callback.mock.calls[0][0].restore).toEqual(DEFAULT_SETTINGS.restore);

      // Unsubscribe removes the exact registered listener
      unsubscribe();
      expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledTimes(1);
      expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledWith(registeredListener);
    });
  });

  describe('whole-number snapshot limits', () => {
    it.each([
      ['snapshots.maxSnapshots', { snapshots: { maxSnapshots: 0.5 } }],
      ['snapshots.maxSnapshots', { snapshots: { maxSnapshots: -1 } }],
      ['snapshots.intervalMinutes', { snapshots: { intervalMinutes: 1.5 } }],
    ])('refuses to import or save an invalid %s: %j', async (name, updates) => {
      await expect(service.importSettings(JSON.stringify(updates))).rejects.toThrow();
      await expect(service.updateSettings(updates)).rejects.toThrow(`${name} must be a whole number`);
      expect(chrome.storage.sync.set).not.toHaveBeenCalled();
    });

    it('replaces invalid limits that are already stored, so later saves still work', async () => {
      syncStore[SETTINGS_STORAGE_KEY] = { snapshots: { enabled: false, maxSnapshots: 0.5 } };
      const settings = await service.getSettings();
      expect(settings.snapshots).toEqual({ ...DEFAULT_SETTINGS.snapshots, enabled: false });
      await expect(service.updateSettings(settings)).resolves.toEqual(settings);
    });

    it('replaces invalid limits in change events from other devices', () => {
      const callback = vi.fn();
      service.onSettingsChanged(callback);
      const listener = vi.mocked(chrome.storage.onChanged.addListener).mock.calls[0][0];
      listener({ [SETTINGS_STORAGE_KEY]: { newValue: { snapshots: { intervalMinutes: 0.5 } } } }, 'sync');
      expect(callback.mock.calls[0][0].snapshots).toEqual(DEFAULT_SETTINGS.snapshots);
    });
  });
});
