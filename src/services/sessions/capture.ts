import type { SessionTab, SessionWindow } from '../../types/session';

export type CaptureScope = 'current' | 'all';

export interface CaptureWindowsOptions {
  scope?: CaptureScope;
  excludeIncognito?: boolean;
  excludeUrls?: string[];
  includeGroups?: boolean;
}

export type CaptureAllWindowsOptions = CaptureWindowsOptions;

export interface CapturedSession {
  windows: SessionWindow[];
  tabCount: number;
  windowCount: number;
  /** Every window in scope, including those left out of `windows` */
  openWindowIds: number[];
}

const VALID_WINDOW_STATES = new Set(['normal', 'minimized', 'maximized', 'fullscreen']);

/**
 * Compile a wildcard URL exclusion pattern into a safe RegExp.
 * Escapes all regex metacharacters except `*` (which maps to `.*`).
 * Returns null for empty or whitespace-only patterns.
 */
export function compileExcludePattern(pattern: string): RegExp | null {
  const trimmed = pattern.trim();
  if (!trimmed) {
    return null;
  }
  const escaped = trimmed
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(escaped);
}

/** Build the check for the "Excluded URLs" setting */
export function createUrlExcluder(patterns: string[]): (url: string) => boolean {
  const compiled = patterns.map(compileExcludePattern).filter((re): re is RegExp => re !== null);
  return (url) => compiled.some((re) => re.test(url));
}

/**
 * Capture open browser windows and their tabs.
 * Defaults to `scope: 'current'` (single current normal window).
 */
export async function captureWindows(
  options: CaptureWindowsOptions = {}
): Promise<CapturedSession> {
  const {
    scope = 'current',
    excludeIncognito = true,
    excludeUrls = [],
    includeGroups = true,
  } = options;

  try {
    let windows: chrome.windows.Window[];
    if (scope === 'current') {
      const currentWindow = await chrome.windows.getCurrent({
        populate: true,
        windowTypes: ['normal'],
      });
      windows = currentWindow ? [currentWindow] : [];
    } else {
      windows = await chrome.windows.getAll({
        populate: true,
        windowTypes: ['normal'],
      });
    }

    const isExcluded = createUrlExcluder(excludeUrls);

    const tabGroupIdNone = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
    const groupCache = new Map<number, { color?: string; title?: string } | null>();

    const sessionWindows: SessionWindow[] = [];
    let totalTabCount = 0;

    for (const win of windows) {
      if (excludeIncognito && win.incognito) {
        continue;
      }

      const tabs = win.tabs || [];
      const sessionTabs: SessionTab[] = [];

      for (const tab of tabs) {
        if (tab.id === undefined || !tab.url || !tab.title) continue;
        if (excludeIncognito && tab.incognito) continue;

        if (isExcluded(tab.url)) {
          continue;
        }

        const sessionTab: SessionTab = {
          id: tab.id,
          index: tab.index,
          url: tab.url,
          title: tab.title,
          favicon: tab.favIconUrl,
          pinned: tab.pinned || false,
          active: tab.active || false,
        };

        if (
          includeGroups &&
          typeof tab.groupId === 'number' &&
          tab.groupId !== tabGroupIdNone &&
          tab.groupId >= 0
        ) {
          sessionTab.groupId = tab.groupId;
          let cachedGroup = groupCache.get(tab.groupId);
          if (cachedGroup === undefined) {
            try {
              const group = await chrome.tabGroups.get(tab.groupId);
              cachedGroup = { color: group.color, title: group.title };
            } catch {
              cachedGroup = null;
            }
            groupCache.set(tab.groupId, cachedGroup);
          }
          if (cachedGroup) {
            sessionTab.groupColor = cachedGroup.color;
            sessionTab.groupTitle = cachedGroup.title;
          }
        }

        sessionTabs.push(sessionTab);
      }

      if (sessionTabs.length > 0) {
        const state =
          win.state && VALID_WINDOW_STATES.has(win.state)
            ? (win.state as SessionWindow['state'])
            : 'normal';

        sessionWindows.push({
          id: win.id ?? 0,
          focused: win.focused || false,
          incognito: win.incognito || false,
          state,
          tabs: sessionTabs,
        });
        totalTabCount += sessionTabs.length;
      }
    }

    return {
      windows: sessionWindows,
      tabCount: totalTabCount,
      windowCount: sessionWindows.length,
      openWindowIds: windows.flatMap((win) => win.id ?? []),
    };
  } catch (error) {
    console.error('❌ Failed to capture windows:', error);
    throw new Error(`Window capture failed: ${error}`);
  }
}

/**
 * Capture all windows with their tabs (or a custom scope if overridden).
 * Preserved for callers such as background Snapshot capture.
 */
export async function captureAllWindows(
  options: CaptureAllWindowsOptions = {}
): Promise<CapturedSession> {
  return captureWindows({ scope: 'all', ...options });
}
