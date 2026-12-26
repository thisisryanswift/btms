import type { LiveState, SessionWindow } from '../../types/session';
import type { BTMSSettings } from '../../types/settings';
import { updateLiveState } from '../../lib/storage';
import { SettingsService } from '../SettingsService';
import { captureAllWindows, createUrlExcluder } from '../sessions/capture';

export const LIVE_STATE_DEBOUNCE_MS = 750;

const BLANK_OR_NEWTAB_URLS = new Set([
  'about:blank',
  'about:newtab',
  'chrome://newtab',
  'chrome://newtab/',
  'chrome://new-tab-page',
  'chrome://new-tab-page/',
  'edge://newtab',
  'edge://newtab/',
]);

/**
 * Check whether a URL is a blank or browser new-tab page.
 */
export function isBlankOrNewTabUrl(url: string): boolean {
  const normalized = url.trim().toLowerCase();
  return normalized.length === 0 || BLANK_OR_NEWTAB_URLS.has(normalized);
}

/**
 * Returns true if the given windows contain at least one meaningful (non-blank/new-tab) tab.
 */
export function hasMeaningfulTabs(windows: SessionWindow[]): boolean {
  for (const win of windows) {
    for (const tab of win.tabs) {
      if (!isBlankOrNewTabUrl(tab.url)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Compare two window sets by their ordered tab URLs per window.
 * Ignores volatile browser metadata (window/tab IDs, focus, favicons, title badges).
 */
export function areWindowSetsEqual(a: SessionWindow[], b: SessionWindow[]): boolean {
  if (a.length !== b.length) {
    return false;
  }

  for (let i = 0; i < a.length; i++) {
    const tabsA = a[i].tabs;
    const tabsB = b[i].tabs;
    if (tabsA.length !== tabsB.length) {
      return false;
    }
    for (let j = 0; j < tabsA.length; j++) {
      if (tabsA[j].url !== tabsB[j].url) {
        return false;
      }
    }
  }

  return true;
}

function buildLiveState(windows: SessionWindow[]): LiveState {
  return {
    windows,
    tabCount: windows.reduce((sum, w) => sum + w.tabs.length, 0),
    windowCount: windows.length,
    updatedAt: Date.now(),
  };
}

/**
 * Read all currently open normal windows, respecting privacy settings. Windows
 * of `previous` that are no longer open are kept: their close has not been handled
 * yet, and `extractClosedWindowFromLiveState` still needs their tabs.
 */
export async function captureLiveState(
  settings: BTMSSettings,
  previous?: LiveState
): Promise<LiveState> {
  const captured = await captureAllWindows({
    excludeIncognito: !settings.privacy.saveIncognito,
    excludeUrls: settings.privacy.excludeUrls,
    includeGroups: true,
  });

  // The settings may have become stricter since these were captured
  const isExcluded = createUrlExcluder(settings.privacy.excludeUrls);
  const closing = (previous?.windows ?? [])
    .filter((w) => !captured.openWindowIds.includes(w.id))
    .filter((w) => settings.privacy.saveIncognito || !w.incognito)
    .map((w) => ({ ...w, tabs: w.tabs.filter((tab) => !isExcluded(tab.url)) }))
    .filter((w) => w.tabs.length > 0);

  return buildLiveState([...captured.windows, ...closing]);
}

/**
 * Capture the open windows and persist them as `live_state` in
 * `chrome.storage.local` (ADR-0001).
 */
export async function captureAndSaveLiveState(
  settingsOverride?: BTMSSettings
): Promise<LiveState> {
  const settings = settingsOverride ?? (await SettingsService.getInstance().getSettings());
  let captured!: LiveState;
  await updateLiveState(async (previous) => (captured = await captureLiveState(settings, previous)));
  return captured;
}

/**
 * Look up a closed window in `live_state` and remove it from `live_state`.
 * Returns the removed window (if present in `live_state`) so callers can
 * promote it to a `window_close` Snapshot without risking duplicate startup recovery.
 */
export async function extractClosedWindowFromLiveState(
  windowId: number
): Promise<SessionWindow | null> {
  let closedWindow: SessionWindow | null = null;

  await updateLiveState((liveState) => {
    closedWindow = liveState?.windows.find((w) => w.id === windowId) ?? null;
    if (!liveState || !closedWindow) {
      return undefined;
    }

    return buildLiveState(liveState.windows.filter((w) => w.id !== windowId));
  });

  return closedWindow;
}

export interface LiveStateDebouncer {
  schedule: () => void;
  cancel: () => void;
  flush: () => Promise<void>;
}

/**
 * Create a debouncer for coalescing rapid tab/window mutation events
 * into a single Live State capture.
 */
export function createLiveStateDebouncer(
  onFlush: () => Promise<unknown> | void,
  delayMs: number = LIVE_STATE_DEBOUNCE_MS
): LiveStateDebouncer {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const flush = async () => {
    cancel();
    try {
      await onFlush();
    } catch (error) {
      console.error('❌ Failed to update Live State:', error);
    }
  };

  const schedule = () => {
    cancel();
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, delayMs);
  };

  return { schedule, cancel, flush };
}
