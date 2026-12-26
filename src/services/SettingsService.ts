import { DEFAULT_SETTINGS, type BTMSSettings, type DeepPartial } from '../types/settings';
import { SETTINGS_STORAGE_KEY } from '../lib/constants';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_THEMES = new Set(['light', 'dark', 'system']);
const VALID_CAPTURE_SCOPES = new Set(['current', 'all']);
const VALID_AI_PROVIDERS = new Set(['chrome', 'local', 'fallback']);
const KNOWN_SECTIONS = new Set(Object.keys(DEFAULT_SETTINGS));

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneDefaults(): BTMSSettings {
  return structuredClone(DEFAULT_SETTINGS);
}

/** Snapshot limits that must be whole numbers of at least 1 */
const WHOLE_NUMBER_LIMITS = ['intervalMinutes', 'maxSnapshots'] as const;

function findInvalidLimits(snapshots: Partial<BTMSSettings['snapshots']> | undefined) {
  return WHOLE_NUMBER_LIMITS.filter((key) => {
    const value = snapshots?.[key];
    return value !== undefined && !(Number.isSafeInteger(value) && value >= 1);
  });
}

function hasDangerousKeys(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => hasDangerousKeys(item));
  }
  if (!isPlainObject(value)) {
    return false;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (DANGEROUS_KEYS.has(key)) {
      return true;
    }
    if (hasDangerousKeys(value[key])) {
      return true;
    }
  }
  return false;
}

function assertOptionalBoolean(obj: Record<string, unknown>, key: string): void {
  if (key in obj && obj[key] !== undefined && typeof obj[key] !== 'boolean') {
    throw new Error(`Invalid boolean for ${key}`);
  }
}

function assertOptionalString(obj: Record<string, unknown>, key: string): void {
  if (key in obj && obj[key] !== undefined && typeof obj[key] !== 'string') {
    throw new Error(`Invalid string for ${key}`);
  }
}

function validateImportedPayload(payload: unknown): DeepPartial<BTMSSettings> {
  if (!isPlainObject(payload)) {
    throw new Error('Invalid settings file format');
  }

  if (hasDangerousKeys(payload)) {
    throw new Error('Invalid settings file format: disallowed keys');
  }

  const recognizedSections = Object.keys(payload).filter((k) => KNOWN_SECTIONS.has(k));
  if (recognizedSections.length === 0) {
    throw new Error('Invalid settings file format: no recognized settings');
  }

  if ('appearance' in payload && payload.appearance !== undefined) {
    if (!isPlainObject(payload.appearance)) {
      throw new Error('Invalid appearance settings');
    }
    if (
      'theme' in payload.appearance &&
      payload.appearance.theme !== undefined &&
      (typeof payload.appearance.theme !== 'string' || !VALID_THEMES.has(payload.appearance.theme))
    ) {
      throw new Error('Invalid theme value');
    }
  }

  if ('capture' in payload && payload.capture !== undefined) {
    if (!isPlainObject(payload.capture)) {
      throw new Error('Invalid capture settings');
    }
    if (
      'defaultScope' in payload.capture &&
      payload.capture.defaultScope !== undefined &&
      (typeof payload.capture.defaultScope !== 'string' ||
        !VALID_CAPTURE_SCOPES.has(payload.capture.defaultScope))
    ) {
      throw new Error('Invalid capture.defaultScope value');
    }
  }

  if ('restore' in payload && payload.restore !== undefined) {
    if (!isPlainObject(payload.restore)) {
      throw new Error('Invalid restore settings');
    }
    assertOptionalBoolean(payload.restore, 'lazyLoad');
    assertOptionalBoolean(payload.restore, 'restoreTabGroups');
  }

  if ('ai' in payload && payload.ai !== undefined) {
    if (!isPlainObject(payload.ai)) {
      throw new Error('Invalid ai settings');
    }
    if (
      'provider' in payload.ai &&
      payload.ai.provider !== undefined &&
      (typeof payload.ai.provider !== 'string' || !VALID_AI_PROVIDERS.has(payload.ai.provider))
    ) {
      throw new Error('Invalid ai.provider value');
    }
    assertOptionalBoolean(payload.ai, 'autoEnrich');
    if ('localEndpoint' in payload.ai && payload.ai.localEndpoint !== undefined) {
      if (!isPlainObject(payload.ai.localEndpoint)) {
        throw new Error('Invalid ai.localEndpoint settings');
      }
      assertOptionalString(payload.ai.localEndpoint, 'baseUrl');
      assertOptionalString(payload.ai.localEndpoint, 'model');
      assertOptionalString(payload.ai.localEndpoint, 'apiKey');
    }
  }

  if ('snapshots' in payload && payload.snapshots !== undefined) {
    if (!isPlainObject(payload.snapshots)) {
      throw new Error('Invalid snapshots settings');
    }
    assertOptionalBoolean(payload.snapshots, 'enabled');
    const [invalidLimit] = findInvalidLimits(payload.snapshots);
    if (invalidLimit) {
      throw new Error(`Invalid whole number for ${invalidLimit}`);
    }
  }

  if ('privacy' in payload && payload.privacy !== undefined) {
    if (!isPlainObject(payload.privacy)) {
      throw new Error('Invalid privacy settings');
    }
    assertOptionalBoolean(payload.privacy, 'saveIncognito');
    if ('excludeUrls' in payload.privacy && payload.privacy.excludeUrls !== undefined) {
      if (
        !Array.isArray(payload.privacy.excludeUrls) ||
        !payload.privacy.excludeUrls.every((u) => typeof u === 'string')
      ) {
        throw new Error('Invalid privacy.excludeUrls value');
      }
    }
  }

  return payload as DeepPartial<BTMSSettings>;
}

/**
 * Service for managing BTMS settings using chrome.storage.sync
 * Settings are synced across user's Chrome profile
 */
export class SettingsService {
  private static instance: SettingsService;

  private constructor() {}

  static getInstance(): SettingsService {
    if (!SettingsService.instance) {
      SettingsService.instance = new SettingsService();
    }
    return SettingsService.instance;
  }

  /**
   * Get all settings deep-merged with cloned defaults
   */
  async getSettings(): Promise<BTMSSettings> {
    try {
      const result = await chrome.storage.sync.get(SETTINGS_STORAGE_KEY);
      const storedSettings = result[SETTINGS_STORAGE_KEY];

      return this.mergeStoredSettings(storedSettings);
    } catch (error) {
      console.error('❌ Failed to load settings:', error);
      return cloneDefaults();
    }
  }

  /**
   * Update settings (deep partial update supported)
   */
  async updateSettings(updates: DeepPartial<BTMSSettings>): Promise<BTMSSettings> {
    try {
      const [invalidLimit] = findInvalidLimits(updates.snapshots);
      if (invalidLimit) {
        throw new Error(`snapshots.${invalidLimit} must be a whole number of at least 1`);
      }

      const currentSettings = await this.getSettings();
      const newSettings = this.deepMerge(currentSettings, updates);

      await chrome.storage.sync.set({
        [SETTINGS_STORAGE_KEY]: newSettings,
      });

      return newSettings;
    } catch (error) {
      console.error('❌ Failed to update settings:', error);
      throw error;
    }
  }

  /**
   * Reset all settings to cloned defaults
   */
  async resetSettings(): Promise<BTMSSettings> {
    try {
      const defaults = cloneDefaults();
      await chrome.storage.sync.set({
        [SETTINGS_STORAGE_KEY]: defaults,
      });

      return cloneDefaults();
    } catch (error) {
      console.error('❌ Failed to reset settings:', error);
      throw error;
    }
  }

  /**
   * Export settings as JSON
   */
  async exportSettings(): Promise<string> {
    const settings = await this.getSettings();
    return JSON.stringify(settings, null, 2);
  }

  /**
   * Import settings from JSON with strict validation
   */
  async importSettings(jsonString: string): Promise<BTMSSettings> {
    try {
      const parsed: unknown = JSON.parse(jsonString);
      const validated = validateImportedPayload(parsed);
      return await this.updateSettings(validated);
    } catch (error) {
      console.error('❌ Failed to import settings:', error);
      throw new Error('Invalid settings file format');
    }
  }

  /**
   * Listen for settings changes in chrome.storage.sync.
   * Returns an unsubscribe function to remove the listener.
   */
  onSettingsChanged(callback: (settings: BTMSSettings) => void): () => void {
    const listener = (
      changes: { [key: string]: chrome.storage.StorageChange },
      namespace: string
    ) => {
      if (namespace === 'sync' && SETTINGS_STORAGE_KEY in changes) {
        const newValue = changes[SETTINGS_STORAGE_KEY].newValue;
        callback(this.mergeStoredSettings(newValue));
      }
    };

    chrome.storage.onChanged.addListener(listener);

    return () => {
      chrome.storage.onChanged.removeListener(listener);
    };
  }

  /**
   * Merge stored settings over the defaults, ignoring keys that no longer exist.
   * A bad limit must not reach Snapshot pruning, where a fractional maxSnapshots
   * would delete every Snapshot, and a removed choice (such as v0.1's "openai"
   * provider) must not reach code that only knows the current ones.
   */
  private mergeStoredSettings(stored: unknown): BTMSSettings {
    const settings = this.deepMerge(cloneDefaults(), stored);
    for (const key of findInvalidLimits(settings.snapshots)) {
      settings.snapshots[key] = DEFAULT_SETTINGS.snapshots[key];
    }
    if (!VALID_THEMES.has(settings.appearance.theme)) {
      settings.appearance.theme = DEFAULT_SETTINGS.appearance.theme;
    }
    if (!VALID_CAPTURE_SCOPES.has(settings.capture.defaultScope)) {
      settings.capture.defaultScope = DEFAULT_SETTINGS.capture.defaultScope;
    }
    if (!VALID_AI_PROVIDERS.has(settings.ai.provider)) {
      settings.ai.provider = DEFAULT_SETTINGS.ai.provider;
    }
    return settings;
  }

  /**
   * Safe schema-bounded deep merge that rejects prototype pollution keys
   * and drops unknown keys outside the target schema.
   */
  private deepMerge<T extends object>(target: T, source: unknown): T {
    const result = structuredClone(target) as Record<string, unknown>;

    if (!isPlainObject(source)) {
      return result as T;
    }

    for (const key of Object.keys(source)) {
      if (DANGEROUS_KEYS.has(key)) {
        continue;
      }
      if (!Object.prototype.hasOwnProperty.call(result, key)) {
        continue;
      }

      const sourceValue = source[key];
      const targetValue = result[key];

      if (sourceValue === undefined) {
        continue;
      }

      if (isPlainObject(targetValue) && isPlainObject(sourceValue)) {
        result[key] = this.deepMerge(targetValue, sourceValue);
      } else if (Array.isArray(targetValue) && Array.isArray(sourceValue)) {
        result[key] = structuredClone(sourceValue);
      } else if (
        !isPlainObject(targetValue) &&
        !Array.isArray(targetValue) &&
        typeof sourceValue === typeof targetValue
      ) {
        result[key] = sourceValue;
      }
    }

    return result as T;
  }
}
