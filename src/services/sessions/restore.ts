import type { Session, SessionTab, SessionWindow } from '../../types/session';
import { getSession } from '../../lib/storage';
import { SettingsService } from '../SettingsService';

export type RestoreTarget = 'new-window' | 'current-window';

export interface RestoreSessionOptions {
  target?: RestoreTarget;
  lazyLoad?: boolean;
  restoreTabGroups?: boolean;
}

export interface RestoreSessionResult {
  session: Session;
  restoredWindowIds: number[];
  restoredTabCount: number;
}

/** How long a lazily restored tab may take to reach its URL before it is left loaded */
const COMMIT_TIMEOUT_MS = 10 * 1000;

type TabGroupColor = NonNullable<chrome.tabGroups.UpdateProperties['color']>;

const VALID_TAB_GROUP_COLORS = new Set<TabGroupColor>([
  'grey',
  'blue',
  'red',
  'yellow',
  'green',
  'pink',
  'purple',
  'cyan',
  'orange',
]);

interface WindowRestoreOptions {
  lazyLoad: boolean;
  restoreTabGroups: boolean;
  /** Collects Lazy Restore discards so slow tabs do not hold up other windows */
  pendingDiscards: Promise<void>[];
}

interface CreatedTabEntry {
  tabId: number;
  source: SessionTab;
}

/** Resolves true once the tab has navigated to its URL, false on timeout */
function waitForCommit(tabId: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(handleUpdate);
      settle();
    };
    const handleUpdate = (updatedId: number, change: { url?: string }) => {
      if (updatedId === tabId && change.url) finish(() => resolve(true));
    };
    const timer = setTimeout(() => finish(() => resolve(false)), COMMIT_TIMEOUT_MS);

    chrome.tabs.onUpdated.addListener(handleUpdate);
    // It may have navigated before the listener was added
    chrome.tabs.get(tabId).then(
      (tab) => {
        if (tab.url) finish(() => resolve(true));
      },
      (error) => finish(() => reject(error))
    );
  });
}

/** Discarding a tab before it has a URL to come back to would leave it blank */
async function discardOnceCommitted(tabId: number): Promise<void> {
  try {
    if (await waitForCommit(tabId)) {
      await chrome.tabs.discard(tabId);
    }
  } catch {
    // Tab was closed or is not discardable (e.g. chrome:// or already discarded)
  }
}

async function restoreTabGroupsForWindow(
  windowId: number,
  createdTabs: CreatedTabEntry[]
): Promise<void> {
  const tabGroupIdNone = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
  const groups = new Map<
    number,
    { tabIds: number[]; title?: string; color?: string }
  >();

  for (const entry of createdTabs) {
    const groupId = entry.source.groupId;
    if (typeof groupId !== 'number' || groupId === tabGroupIdNone || groupId < 0) {
      continue;
    }
    const existing = groups.get(groupId);
    if (existing) {
      existing.tabIds.push(entry.tabId);
    } else {
      groups.set(groupId, {
        tabIds: [entry.tabId],
        title: entry.source.groupTitle,
        color: entry.source.groupColor,
      });
    }
  }

  for (const group of groups.values()) {
    if (group.tabIds.length === 0) continue;
    try {
      const newGroupId = await chrome.tabs.group({
        tabIds: group.tabIds as [number, ...number[]],
        createProperties: { windowId },
      });

      const updateProps: chrome.tabGroups.UpdateProperties = {};
      if (group.title !== undefined) {
        updateProps.title = group.title;
      }
      if (
        group.color !== undefined &&
        VALID_TAB_GROUP_COLORS.has(group.color as TabGroupColor)
      ) {
        updateProps.color = group.color as TabGroupColor;
      }

      if (Object.keys(updateProps).length > 0) {
        await chrome.tabGroups.update(newGroupId, updateProps);
      }
    } catch (error) {
      console.warn('⚠️ Failed to restore tab group:', error);
    }
  }
}

async function finalizeRestoredWindow(
  windowId: number,
  createdTabs: CreatedTabEntry[],
  options: WindowRestoreOptions & { firstTabAlreadyActive: boolean }
): Promise<void> {
  if (createdTabs.length === 0) return;

  const activeEntry =
    createdTabs.find((entry) => entry.source.active) ?? createdTabs[0];

  const isFirstTabActive =
    options.firstTabAlreadyActive && activeEntry.tabId === createdTabs[0].tabId;

  if (!isFirstTabActive) {
    try {
      await chrome.tabs.update(activeEntry.tabId, { active: true });
    } catch (error) {
      console.warn('⚠️ Failed to activate restored tab:', error);
    }
  }

  if (options.restoreTabGroups) {
    await restoreTabGroupsForWindow(windowId, createdTabs);
  }

  if (options.lazyLoad) {
    for (const entry of createdTabs) {
      if (entry.tabId === activeEntry.tabId) {
        continue;
      }
      options.pendingDiscards.push(discardOnceCommitted(entry.tabId));
    }
  }
}

/**
 * Chrome rejects focused minimized windows and unfocused maximized or
 * fullscreen ones, so leave `focused` out where the saved value is not allowed.
 */
function getWindowState({ state, focused }: SessionWindow) {
  const isAllowed = state === 'normal' || focused === (state !== 'minimized');
  return isAllowed ? { state, focused } : { state };
}

function normalizeUrl(url: string | undefined): string | undefined {
  try {
    return url && new URL(url).href;
  } catch {
    return url;
  }
}

/** Pair opened tabs with saved ones, allowing for URLs that Chrome left out */
function matchOpenedTabs(openedTabs: chrome.tabs.Tab[], savedTabs: SessionTab[]): CreatedTabEntry[] {
  const entries: CreatedTabEntry[] = [];
  let next = 0;
  for (const [index, { id, url, pendingUrl }] of openedTabs.entries()) {
    const openedUrl = normalizeUrl(pendingUrl || url);
    const match =
      openedTabs.length === savedTabs.length
        ? index
        : savedTabs.findIndex((tab, i) => i >= next && normalizeUrl(tab.url) === openedUrl);
    if (match === -1) continue;
    next = match + 1;
    if (id !== undefined) entries.push({ tabId: id, source: savedTabs[match] });
  }
  return entries;
}

/**
 * Without access Chrome still opens a private window but does not return it, so
 * this has to be checked before opening one.
 */
async function assertIncognitoAccess(): Promise<void> {
  if (!(await chrome.extension.isAllowedIncognitoAccess())) {
    throw new Error('Private windows can only be restored when BTMS is allowed in Incognito');
  }
}

/**
 * Open one saved tab: in the background, or in a private window if it was
 * private. As in `restorePrivateWindow`, tabs.create is not safe for those.
 */
export async function openSavedTab(url: string, incognito: boolean): Promise<void> {
  if (incognito) {
    await assertIncognitoAccess();
    await chrome.windows.create({ url, incognito: true });
  } else {
    await chrome.tabs.create({ url, active: false });
  }
}

/**
 * Reopen a private window as a private window, or fail. All tabs are opened by
 * windows.create: for URLs not allowed in private windows, tabs.create would
 * silently use a regular window.
 */
async function restorePrivateWindow(
  win: SessionWindow,
  options: WindowRestoreOptions
): Promise<{ windowId: number; tabCount: number }> {
  await assertIncognitoAccess();

  const newWindow = await chrome.windows.create({
    url: win.tabs.map((tab) => tab.url),
    incognito: true,
    ...getWindowState(win),
  });
  if (!newWindow?.id) {
    throw new Error('Failed to create window for session restore');
  }

  const createdTabs = matchOpenedTabs(newWindow.tabs ?? [], win.tabs);
  for (const { tabId, source } of createdTabs) {
    if (source.pinned) {
      await chrome.tabs.update(tabId, { pinned: true });
    }
  }

  await finalizeRestoredWindow(newWindow.id, createdTabs, {
    ...options,
    firstTabAlreadyActive: true,
  });

  return { windowId: newWindow.id, tabCount: createdTabs.length };
}

async function restoreWindowInNewWindow(
  win: SessionWindow,
  options: WindowRestoreOptions
): Promise<{ windowId: number; tabCount: number }> {
  if (win.incognito) {
    return restorePrivateWindow(win, options);
  }

  const [firstTab, ...remainingTabs] = win.tabs;
  const newWindow = await chrome.windows.create({
    url: firstTab.url,
    ...getWindowState(win),
  });

  if (!newWindow?.id) {
    throw new Error('Failed to create window for session restore');
  }

  const createdTabs: CreatedTabEntry[] = [];
  const initialTab = newWindow.tabs?.[0];
  if (initialTab?.id !== undefined) {
    if (firstTab.pinned) {
      await chrome.tabs.update(initialTab.id, { pinned: true });
    }
    createdTabs.push({ tabId: initialTab.id, source: firstTab });
  } else {
    // Fallback if Chrome did not populate tabs on windows.create
    const createdFirst = await chrome.tabs.create({
      windowId: newWindow.id,
      url: firstTab.url,
      active: false,
      pinned: firstTab.pinned,
    });
    if (createdFirst.id !== undefined) {
      createdTabs.push({ tabId: createdFirst.id, source: firstTab });
    }
  }

  for (const tab of remainingTabs) {
    const created = await chrome.tabs.create({
      windowId: newWindow.id,
      url: tab.url,
      active: false,
      pinned: tab.pinned,
    });
    if (created.id !== undefined) {
      createdTabs.push({ tabId: created.id, source: tab });
    }
  }

  await finalizeRestoredWindow(newWindow.id, createdTabs, {
    ...options,
    firstTabAlreadyActive: initialTab?.id !== undefined,
  });

  return { windowId: newWindow.id, tabCount: createdTabs.length };
}

async function restoreIntoCurrentWindow(
  windows: SessionWindow[],
  options: WindowRestoreOptions
): Promise<{ windowId: number; tabCount: number }> {
  const allTabs = windows.flatMap((w) => w.tabs);
  const currentWindow = await chrome.windows.getCurrent();
  if (!currentWindow?.id) {
    throw new Error('No current window available to append restored tabs');
  }

  const createdTabs: CreatedTabEntry[] = [];
  for (const tab of allTabs) {
    const created = await chrome.tabs.create({
      windowId: currentWindow.id,
      url: tab.url,
      active: false,
      pinned: tab.pinned,
    });
    if (created.id !== undefined) {
      createdTabs.push({ tabId: created.id, source: tab });
    }
  }

  await finalizeRestoredWindow(currentWindow.id, createdTabs, {
    ...options,
    firstTabAlreadyActive: false,
  });

  return { windowId: currentWindow.id, tabCount: createdTabs.length };
}

/**
 * Restore a Session's windows, tabs, pinned states, active tabs, and Chrome Tab Groups.
 * Uses real Chrome MV3 Lazy Restore (never Firefox's `discarded: true` on tabs.create).
 * Private windows always get a private window of their own, whatever the target.
 * A window that cannot be opened does not stop the others; the failure is
 * reported once all windows have been tried.
 */
export async function restoreSession(
  session: Session,
  options: RestoreSessionOptions = {}
): Promise<RestoreSessionResult> {
  const settings = await SettingsService.getInstance().getSettings();
  const target: RestoreTarget = options.target ?? 'new-window';
  const lazyLoad = options.lazyLoad ?? settings.restore.lazyLoad;
  const restoreTabGroups = options.restoreTabGroups ?? settings.restore.restoreTabGroups;

  const pendingDiscards: Promise<void>[] = [];
  const windowOptions: WindowRestoreOptions = { lazyLoad, restoreTabGroups, pendingDiscards };

  const restoredWindowIds: number[] = [];
  let restoredTabCount = 0;
  let focusedWindowId: number | undefined;
  let failedWindowCount = 0;
  let firstError: unknown;

  const restorable = session.windows.filter((win) => win.tabs.length > 0);
  const forCurrentWindow =
    target === 'current-window' ? restorable.filter((win) => !win.incognito) : [];
  const forNewWindows = restorable.filter((win) => !forCurrentWindow.includes(win));

  const recordFailure = (error: unknown, windowCount: number) => {
    console.error('❌ Failed to restore window:', error);
    failedWindowCount += windowCount;
    firstError ??= error;
  };

  if (forCurrentWindow.length > 0) {
    try {
      const result = await restoreIntoCurrentWindow(forCurrentWindow, windowOptions);
      restoredWindowIds.push(result.windowId);
      restoredTabCount += result.tabCount;
    } catch (error) {
      recordFailure(error, forCurrentWindow.length);
    }
  }

  for (const win of forNewWindows) {
    try {
      const result = await restoreWindowInNewWindow(win, windowOptions);
      restoredWindowIds.push(result.windowId);
      restoredTabCount += result.tabCount;
      if (win.focused && win.state !== 'minimized') {
        focusedWindowId = result.windowId;
      }
    } catch (error) {
      recordFailure(error, 1);
    }
  }

  // Windows opened later may have taken focus
  if (focusedWindowId !== undefined) {
    try {
      await chrome.windows.update(focusedWindowId, { focused: true });
    } catch (error) {
      console.warn('⚠️ Failed to focus restored window:', error);
    }
  }

  await Promise.all(pendingDiscards);

  if (failedWindowCount > 0) {
    const reason = firstError instanceof Error ? firstError.message : String(firstError);
    throw new Error(
      `Failed to restore ${failedWindowCount} of ${restorable.length} windows: ${reason}`
    );
  }

  return {
    session,
    restoredWindowIds,
    restoredTabCount,
  };
}

/**
 * Load a Session by ID from storage and restore it.
 */
export async function restoreSessionById(
  sessionId: string,
  options: RestoreSessionOptions = {}
): Promise<RestoreSessionResult> {
  const session = await getSession(sessionId);
  if (!session) {
    throw new Error(`Session ${sessionId} not found`);
  }
  return restoreSession(session, options);
}
