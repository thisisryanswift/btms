import type { Session, SessionTab, SessionWindow } from '../../types/session';
import { addSession, getSession, updateSession } from '../../lib/storage';
import { generateSessionId } from '../../lib/uuid';
import { SettingsService } from '../SettingsService';
import { captureWindows, createUrlExcluder, type CaptureScope } from './capture';
import { isSafeUrl } from './urlValidation';

export interface SaveSessionOptions {
  name?: string;
  scope?: CaptureScope;
  tags?: string[];
  /**
   * Optional fire-and-forget callback invoked after the Session is persisted.
   * Callers can use this to trigger async AI Enrichment without blocking save.
   */
  onSaved?: (session: Session) => void;
}

export type UpdateSessionTabInput = Partial<
  Pick<SessionTab, 'title' | 'url' | 'pinned' | 'groupTitle' | 'groupColor'>
>;

/**
 * Deterministic, synchronous fallback name for instant Session saves.
 * Never blocks on LLM availability or network latency (ADR-0002).
 */
export function generateFallbackSessionName(
  windows: SessionWindow[],
  now: number = Date.now()
): string {
  const allTabs = windows.flatMap((w) => w.tabs);
  const tabCount = allTabs.length;

  for (const tab of allTabs) {
    try {
      const host = new URL(tab.url).hostname.replace(/^www\./, '');
      if (host) {
        const label = tabCount === 1 ? '1 tab' : `${tabCount} tabs`;
        return `${host} (${label})`;
      }
    } catch {
      // ignore unparseable URL
    }
  }

  return `Session ${new Date(now).toLocaleString()}`;
}

function recountSessionWindows(windows: SessionWindow[]): {
  windows: SessionWindow[];
  tabCount: number;
  windowCount: number;
} {
  const cleanedWindows = windows
    .filter((w) => w.tabs.length > 0)
    .map((w) => ({
      ...w,
      tabs: w.tabs.map((tab, index) => ({ ...tab, index })),
    }));

  const tabCount = cleanedWindows.reduce((sum, w) => sum + w.tabs.length, 0);
  return {
    windows: cleanedWindows,
    tabCount,
    windowCount: cleanedWindows.length,
  };
}

/**
 * Capture and immediately persist a Session with a deterministic fallback name.
 * Defaults to `settings.capture.defaultScope` ('current') unless overridden.
 */
export async function saveSession(options: SaveSessionOptions = {}): Promise<Session> {
  const settings = await SettingsService.getInstance().getSettings();
  const scope: CaptureScope = options.scope ?? settings.capture.defaultScope;

  const captured = await captureWindows({
    scope,
    excludeIncognito: !settings.privacy.saveIncognito,
    excludeUrls: settings.privacy.excludeUrls,
    includeGroups: true,
  });

  if (captured.tabCount === 0) {
    throw new Error('No tabs available to save');
  }

  const now = Date.now();
  const trimmedName = options.name?.trim();
  const session: Session = {
    id: generateSessionId(),
    name: trimmedName || generateFallbackSessionName(captured.windows, now),
    tags: options.tags ? [...options.tags] : [],
    windows: captured.windows,
    tabCount: captured.tabCount,
    windowCount: captured.windowCount,
    createdAt: now,
    updatedAt: now,
  };

  await addSession(session);

  if (options.onSaved) {
    try {
      options.onSaved(session);
    } catch (error) {
      console.error('❌ onSaved callback threw:', error);
    }
  }

  return session;
}

/**
 * Save & Close: capture tabs/windows, persist the Session FIRST,
 * then safely close the captured windows/tabs.
 * If closing would leave Chrome with zero normal windows, opens a blank window first.
 */
export async function saveAndCloseSession(options: SaveSessionOptions = {}): Promise<Session> {
  // Persist first — if capture or storage fails, nothing is closed.
  const session = await saveSession(options);

  const capturedTabIdsByWindow = new Map<number, number[]>();
  for (const win of session.windows) {
    capturedTabIdsByWindow.set(
      win.id,
      win.tabs.map((t) => t.id)
    );
  }

  const allNormalWindows = await chrome.windows.getAll({
    populate: true,
    windowTypes: ['normal'],
  });

  // Check whether any normal window will remain open with at least one uncaptured tab
  let hasSurvivingWindow = false;
  const wholeWindowIdsToClose: number[] = [];
  const partialTabIdsToClose: number[] = [];

  for (const win of allNormalWindows) {
    if (win.id === undefined) continue;
    const capturedTabIds = capturedTabIdsByWindow.get(win.id);

    if (!capturedTabIds) {
      hasSurvivingWindow = true;
      continue;
    }

    const capturedSet = new Set(capturedTabIds);
    const openTabs = win.tabs || [];
    const remainingTabs = openTabs.filter((t) => t.id !== undefined && !capturedSet.has(t.id));

    if (remainingTabs.length > 0) {
      hasSurvivingWindow = true;
      partialTabIdsToClose.push(...capturedTabIds);
    } else {
      wholeWindowIdsToClose.push(win.id);
    }
  }

  // Keep Chrome usable if we are about to close the last open normal window
  if (!hasSurvivingWindow && (wholeWindowIdsToClose.length > 0 || partialTabIdsToClose.length > 0)) {
    await chrome.windows.create({});
  }

  if (partialTabIdsToClose.length > 0) {
    await chrome.tabs.remove(partialTabIdsToClose);
  }

  for (const winId of wholeWindowIdsToClose) {
    await chrome.windows.remove(winId);
  }

  return session;
}

/**
 * Update an existing Session in place with the current window's tabs.
 * Replaces windows/tabs, recalculates counts, and bumps `updatedAt`.
 */
export async function updateSessionWithCurrentWindow(sessionId: string): Promise<Session> {
  const existing = await getSession(sessionId);
  if (!existing) {
    throw new Error(`Session ${sessionId} not found`);
  }

  const settings = await SettingsService.getInstance().getSettings();
  const captured = await captureWindows({
    scope: 'current',
    excludeIncognito: !settings.privacy.saveIncognito,
    excludeUrls: settings.privacy.excludeUrls,
    includeGroups: true,
  });

  if (captured.tabCount === 0) {
    throw new Error('No tabs available in current window');
  }

  const updated = await updateSession(sessionId, {
    windows: captured.windows,
    tabCount: captured.tabCount,
    windowCount: captured.windowCount,
  });

  if (!updated) {
    throw new Error(`Session ${sessionId} not found`);
  }

  return updated;
}

/** Change a Session's windows from their latest stored state, as a single step. */
async function changeSessionWindows(
  sessionId: string,
  change: (windows: SessionWindow[]) => SessionWindow[]
): Promise<Session> {
  const updated = await updateSession(sessionId, (session) =>
    recountSessionWindows(change(session.windows))
  );
  if (!updated) {
    throw new Error(`Session ${sessionId} not found`);
  }
  return updated;
}

/**
 * Chrome's tab ID alone is not enough: "Add current tab" can save one browser tab
 * more than once, so those copies carry a `savedId`. A capture never repeats an ID.
 */
function isSameSavedTab(tab: SessionTab, target: SessionTab | undefined): boolean {
  if (!target || tab.savedId !== target.savedId) {
    return false;
  }
  return tab.savedId !== undefined || (tab.id === target.id && tab.url === target.url);
}

/**
 * Change (or, by returning null, remove) one tab of a Session. An overlapping
 * change may have moved the tab by the time this one runs, so it is looked up
 * again instead of trusting its position. `shownTab` is the tab the user acted
 * on; without it, the tab stored at that position when called is used.
 */
async function changeTab(
  sessionId: string,
  windowIndex: number,
  tabIndex: number,
  shownTab: SessionTab | undefined,
  change: (tab: SessionTab) => SessionTab | null
): Promise<Session> {
  const target =
    shownTab ?? (await getSession(sessionId))?.windows[windowIndex]?.tabs[tabIndex];

  return changeSessionWindows(sessionId, (windows) => {
    const atPosition = windows[windowIndex]?.tabs[tabIndex];
    const matches = windows.flatMap((w) => w.tabs).filter((tab) => isSameSavedTab(tab, target));
    const found = matches.find((tab) => tab === atPosition) ?? matches[0];
    // Without a match at its position, look-alikes cannot be told apart
    if (!found || (found !== atPosition && matches.length > 1)) {
      throw new Error('Tab not found in session');
    }

    const changed = change(found);
    return windows.map((w) => ({
      ...w,
      tabs: w.tabs.flatMap((tab) => (tab === found ? (changed ?? []) : tab)),
    }));
  });
}

/**
 * Append the currently active tab to an existing Session and bump `updatedAt`.
 * Private and regular tabs never share a saved window: a private URL in a
 * regular one would be restored outside Incognito.
 */
export async function addCurrentTabToSession(sessionId: string): Promise<Session> {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab || activeTab.id === undefined || !activeTab.url || !activeTab.title) {
    throw new Error('No active tab available to add');
  }

  const incognito = Boolean(activeTab.incognito);
  const { privacy } = await SettingsService.getInstance().getSettings();
  if (incognito && !privacy.saveIncognito) {
    throw new Error('Turn on "Include Incognito Windows" in Settings to save private tabs');
  }
  if (createUrlExcluder(privacy.excludeUrls)(activeTab.url)) {
    throw new Error('This tab matches your "Excluded URLs" in Settings, so it was not saved');
  }

  const tabGroupIdNone = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
  const newTab: SessionTab = {
    id: activeTab.id,
    savedId: crypto.randomUUID(),
    index: 0,
    url: activeTab.url,
    title: activeTab.title,
    favicon: activeTab.favIconUrl,
    pinned: activeTab.pinned || false,
    active: false,
  };

  if (
    typeof activeTab.groupId === 'number' &&
    activeTab.groupId !== tabGroupIdNone &&
    activeTab.groupId >= 0
  ) {
    newTab.groupId = activeTab.groupId;
    try {
      const group = await chrome.tabGroups.get(activeTab.groupId);
      newTab.groupColor = group.color;
      newTab.groupTitle = group.title;
    } catch {
      // Ignore missing tab group
    }
  }

  return changeSessionWindows(sessionId, (windows) => {
    const windowIndex = windows.findIndex((w) => Boolean(w.incognito) === incognito);
    if (windowIndex === -1) {
      return [
        ...windows,
        {
          id: activeTab.windowId ?? 0,
          focused: windows.length === 0,
          incognito,
          state: 'normal',
          tabs: [newTab],
        },
      ];
    }
    return windows.map((w, i) => (i === windowIndex ? { ...w, tabs: [...w.tabs, newTab] } : w));
  });
}

/**
 * Remove a single tab from a Session by (windowIndex, tabIndex).
 * Prunes empty windows, re-indexes remaining tabs, updates counts and `updatedAt`.
 */
export async function removeTabFromSession(
  sessionId: string,
  windowIndex: number,
  tabIndex: number,
  shownTab?: SessionTab
): Promise<Session> {
  return changeTab(sessionId, windowIndex, tabIndex, shownTab, () => null);
}

/**
 * Edit a single tab inside a Session by (windowIndex, tabIndex).
 * Validates URL scheme if `url` is modified and bumps `updatedAt`.
 */
export async function updateTabInSession(
  sessionId: string,
  windowIndex: number,
  tabIndex: number,
  updates: UpdateSessionTabInput,
  shownTab?: SessionTab
): Promise<Session> {
  if (updates.url !== undefined && !isSafeUrl(updates.url)) {
    throw new Error(`Unsafe URL scheme: ${updates.url}`);
  }

  return changeTab(sessionId, windowIndex, tabIndex, shownTab, (tab) => {
    const nextTab: SessionTab = { ...tab };
    if (updates.title !== undefined) {
      nextTab.title = updates.title.trim() || tab.title;
    }
    if (updates.url !== undefined) {
      nextTab.url = updates.url.trim();
    }
    if (updates.pinned !== undefined) {
      nextTab.pinned = Boolean(updates.pinned);
    }
    if (updates.groupTitle !== undefined) {
      nextTab.groupTitle = updates.groupTitle;
    }
    if (updates.groupColor !== undefined) {
      nextTab.groupColor = updates.groupColor;
    }
    return nextTab;
  });
}
