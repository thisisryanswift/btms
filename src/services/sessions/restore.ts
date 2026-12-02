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

interface CreatedTabEntry {
  tabId: number;
  source: SessionTab;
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
  options: { lazyLoad: boolean; restoreTabGroups: boolean; firstTabAlreadyActive: boolean }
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
      try {
        await chrome.tabs.discard(entry.tabId);
      } catch {
        // Tab may not be discardable (e.g. chrome:// or already discarded)
      }
    }
  }
}

async function restoreWindowInNewWindow(
  win: SessionWindow,
  options: { lazyLoad: boolean; restoreTabGroups: boolean }
): Promise<{ windowId: number; tabCount: number } | null> {
  if (win.tabs.length === 0) {
    return null;
  }

  const [firstTab, ...remainingTabs] = win.tabs;
  const newWindow = await chrome.windows.create({
    url: firstTab.url,
    focused: win.focused,
    state: win.state,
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
    lazyLoad: options.lazyLoad,
    restoreTabGroups: options.restoreTabGroups,
    firstTabAlreadyActive: initialTab?.id !== undefined,
  });

  return { windowId: newWindow.id, tabCount: createdTabs.length };
}

async function restoreIntoCurrentWindow(
  session: Session,
  options: { lazyLoad: boolean; restoreTabGroups: boolean }
): Promise<{ windowId: number; tabCount: number } | null> {
  const allTabs = session.windows.flatMap((w) => w.tabs);
  if (allTabs.length === 0) {
    return null;
  }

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
    lazyLoad: options.lazyLoad,
    restoreTabGroups: options.restoreTabGroups,
    firstTabAlreadyActive: false,
  });

  return { windowId: currentWindow.id, tabCount: createdTabs.length };
}

/**
 * Restore a Session's windows, tabs, pinned states, active tabs, and Chrome Tab Groups.
 * Uses real Chrome MV3 Lazy Restore (never Firefox's `discarded: true` on tabs.create).
 */
export async function restoreSession(
  session: Session,
  options: RestoreSessionOptions = {}
): Promise<RestoreSessionResult> {
  const settings = await SettingsService.getInstance().getSettings();
  const target: RestoreTarget = options.target ?? 'new-window';
  const lazyLoad = options.lazyLoad ?? settings.restore.lazyLoad;
  const restoreTabGroups = options.restoreTabGroups ?? settings.restore.restoreTabGroups;

  const restoredWindowIds: number[] = [];
  let restoredTabCount = 0;

  if (target === 'current-window') {
    const result = await restoreIntoCurrentWindow(session, {
      lazyLoad,
      restoreTabGroups,
    });
    if (result) {
      restoredWindowIds.push(result.windowId);
      restoredTabCount += result.tabCount;
    }
  } else {
    for (const win of session.windows) {
      const result = await restoreWindowInNewWindow(win, {
        lazyLoad,
        restoreTabGroups,
      });
      if (result) {
        restoredWindowIds.push(result.windowId);
        restoredTabCount += result.tabCount;
      }
    }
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
