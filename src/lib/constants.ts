/**
 * Centralized storage keys for chrome.storage
 * Single source of truth for all storage key names (ADR-0003)
 */

/** Key for intentional Sessions in chrome.storage.local */
export const SESSIONS_STORAGE_KEY = 'sessions';

/** Key for automatic recovery Snapshots in chrome.storage.local */
export const SNAPSHOTS_STORAGE_KEY = 'snapshots';

/** Key for debounced Live State in chrome.storage.local */
export const LIVE_STATE_STORAGE_KEY = 'live_state';

/** Key for settings in chrome.storage.sync */
export const SETTINGS_STORAGE_KEY = 'btms_settings';

/** Centralized React Query cache keys */
export const QUERY_KEYS = {
  sessions: ['sessions'] as const,
  snapshots: ['snapshots'] as const,
  settings: ['settings'] as const,
} as const;
