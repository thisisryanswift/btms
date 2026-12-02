import type { Session, SessionTab, SessionWindow } from '../../types/session';
import { addSession, getSession, updateSession } from '../../lib/storage';
import { generateSessionId } from '../../lib/uuid';
import { SettingsService } from '../SettingsService';
import { captureWindows, type CaptureScope } from './capture';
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

/**
 * Append the currently active tab to an existing Session and bump `updatedAt`.
 */
export async function addCurrentTabToSession(sessionId: string): Promise<Session> {
  const existing = await getSession(sessionId);
  if (!existing) {
    throw new Error(`Session ${sessionId} not found`);
  }

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab || activeTab.id === undefined || !activeTab.url || !activeTab.title) {
    throw new Error('No active tab available to add');
  }

  const tabGroupIdNone = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
  const newTab: SessionTab = {
    id: activeTab.id,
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

  const nextWindows: SessionWindow[] = existing.windows.map((w) => ({
    ...w,
    tabs: [...w.tabs],
  }));

  if (nextWindows.length === 0) {
    nextWindows.push({
      id: activeTab.windowId ?? 0,
      focused: true,
      incognito: activeTab.incognito || false,
      state: 'normal',
      tabs: [newTab],
    });
  } else {
    nextWindows[0].tabs.push(newTab);
  }

  const recounted = recountSessionWindows(nextWindows);
  const updated = await updateSession(sessionId, recounted);
  if (!updated) {
    throw new Error(`Session ${sessionId} not found`);
  }

  return updated;
}

/**
 * Remove a single tab from a Session by (windowIndex, tabIndex).
 * Prunes empty windows, re-indexes remaining tabs, updates counts and `updatedAt`.
 */
export async function removeTabFromSession(
  sessionId: string,
  windowIndex: number,
  tabIndex: number
): Promise<Session> {
  const existing = await getSession(sessionId);
  if (!existing) {
    throw new Error(`Session ${sessionId} not found`);
  }

  const targetWindow = existing.windows[windowIndex];
  if (!targetWindow || !targetWindow.tabs[tabIndex]) {
    throw new Error('Tab not found in session');
  }

  const nextWindows: SessionWindow[] = existing.windows.map((w, wIdx) => ({
    ...w,
    tabs: wIdx === windowIndex ? w.tabs.filter((_, tIdx) => tIdx !== tabIndex) : [...w.tabs],
  }));

  const recounted = recountSessionWindows(nextWindows);
  const updated = await updateSession(sessionId, recounted);
  if (!updated) {
    throw new Error(`Session ${sessionId} not found`);
  }

  return updated;
}

/**
 * Edit a single tab inside a Session by (windowIndex, tabIndex).
 * Validates URL scheme if `url` is modified and bumps `updatedAt`.
 */
export async function updateTabInSession(
  sessionId: string,
  windowIndex: number,
  tabIndex: number,
  updates: UpdateSessionTabInput
): Promise<Session> {
  const existing = await getSession(sessionId);
  if (!existing) {
    throw new Error(`Session ${sessionId} not found`);
  }

  const targetWindow = existing.windows[windowIndex];
  const targetTab = targetWindow?.tabs[tabIndex];
  if (!targetWindow || !targetTab) {
    throw new Error('Tab not found in session');
  }

  if (updates.url !== undefined && !isSafeUrl(updates.url)) {
    throw new Error(`Unsafe URL scheme: ${updates.url}`);
  }

  const nextTab: SessionTab = { ...targetTab };
  if (updates.title !== undefined) {
    nextTab.title = updates.title.trim() || targetTab.title;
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

  const nextWindows: SessionWindow[] = existing.windows.map((w, wIdx) => ({
    ...w,
    tabs: wIdx === windowIndex
      ? w.tabs.map((t, tIdx) => (tIdx === tabIndex ? nextTab : t))
      : [...w.tabs],
  }));

  const recounted = recountSessionWindows(nextWindows);
  const updated = await updateSession(sessionId, recounted);
  if (!updated) {
    throw new Error(`Session ${sessionId} not found`);
  }

  return updated;
}
