/**
 * Shared storage utilities for Sessions, Snapshots, and Live State
 * Single source of truth for chrome.storage.local operations (ADR-0003)
 */

import type { LiveState, Session, Snapshot } from '../types/session';
import {
  LIVE_STATE_STORAGE_KEY,
  SESSIONS_STORAGE_KEY,
  SNAPSHOTS_STORAGE_KEY,
} from './constants';

// Re-export storage keys for convenience
export { SESSIONS_STORAGE_KEY, SNAPSHOTS_STORAGE_KEY, LIVE_STATE_STORAGE_KEY };

async function withLock(key: string, task: () => Promise<void>): Promise<void> {
  await navigator.locks.request(`btms-${key}`, task);
}

/**
 * Read, change and write back one stored value as a single step. The Web Lock is
 * shared by the service worker and every extension page, so overlapping changes
 * cannot overwrite each other. Do not call it (or anything using it for the same
 * key) from inside `update`: the lock is not reentrant.
 */
async function updateValue<T>(
  key: string,
  update: (current: T | undefined) => T | undefined | Promise<T | undefined>
): Promise<void> {
  await withLock(key, async () => {
    const result = await chrome.storage.local.get(key);
    const current = result[key] as T | undefined;
    const next = await update(current);
    if (next !== undefined && next !== current) {
      await chrome.storage.local.set({ [key]: next });
    }
  });
}

/** `updateValue` for a stored list. Return the same array to write nothing. */
async function updateList<T>(key: string, update: (items: T[]) => T[]): Promise<void> {
  await updateValue<T[]>(key, (stored) => {
    const current = stored || [];
    const next = update(current);
    return next === current ? undefined : next;
  });
}

// ---------------------------------------------------------------------------
// Sessions CRUD (`sessions` key in chrome.storage.local)
// ---------------------------------------------------------------------------

/**
 * Give every tab without a `savedId` one, so that it can be told apart from
 * identical copies. Returns the same array if none is missing.
 */
function withSavedIds(sessions: Session[]): Session[] {
  const isComplete = (session: Session) =>
    session.windows.every((win) => win.tabs.every((tab) => tab.savedId));
  if (sessions.every(isComplete)) {
    return sessions;
  }
  return sessions.map((session) =>
    isComplete(session)
      ? session
      : {
          ...session,
          windows: session.windows.map((win) => ({
            ...win,
            tabs: win.tabs.map((tab) =>
              tab.savedId ? tab : { ...tab, savedId: crypto.randomUUID() }
            ),
          })),
        }
  );
}

/**
 * Read all Sessions. Tabs saved by versions without `savedId` get one stored first,
 * so every reader sees the same IDs.
 */
export async function getSessions(): Promise<Session[]> {
  const result = await chrome.storage.local.get(SESSIONS_STORAGE_KEY);
  const stored = (result[SESSIONS_STORAGE_KEY] as Session[] | undefined) || [];
  if (withSavedIds(stored) === stored) {
    return stored;
  }

  try {
    let sessions = stored;
    await updateSessions((latest) => (sessions = latest));
    return sessions;
  } catch (error) {
    // Still readable; tabs without an ID just cannot be changed one by one
    console.error('❌ Failed to store IDs for saved tabs:', error);
    return stored;
  }
}

/**
 * Change the Session list atomically. Return the same array to write nothing.
 */
export async function updateSessions(update: (sessions: Session[]) => Session[]): Promise<void> {
  await updateList<Session>(SESSIONS_STORAGE_KEY, (stored) =>
    withSavedIds(update(withSavedIds(stored)))
  );
}

export async function saveSessions(sessions: Session[]): Promise<void> {
  await updateSessions(() => sessions);
}

export async function addSession(session: Session): Promise<void> {
  await updateSessions((sessions) => [session, ...sessions]);
}

export async function getSession(id: string): Promise<Session | null> {
  const sessions = await getSessions();
  return sessions.find((s) => s.id === id) || null;
}

/**
 * Change one Session atomically. Pass a function when the updates depend on what
 * is stored; it gets the latest Session, and nothing is written if it throws.
 */
export async function updateSession(
  id: string,
  updates: Partial<Session> | ((session: Session) => Partial<Session>)
): Promise<Session | null> {
  let updated: Session | null = null;
  await updateSessions((sessions) => {
    const existing = sessions.find((s) => s.id === id);
    if (!existing) {
      return sessions;
    }
    const changes = typeof updates === 'function' ? updates(existing) : updates;
    const next: Session = { ...existing, ...changes, updatedAt: Date.now() };
    updated = next;
    return sessions.map((s) => (s === existing ? next : s));
  });
  return updated;
}

export async function deleteSession(id: string): Promise<void> {
  await updateSessions((sessions) => sessions.filter((s) => s.id !== id));
}

// ---------------------------------------------------------------------------
// Snapshots CRUD (`snapshots` key in chrome.storage.local)
// ---------------------------------------------------------------------------

export async function getSnapshots(): Promise<Snapshot[]> {
  const result = await chrome.storage.local.get(SNAPSHOTS_STORAGE_KEY);
  return (result[SNAPSHOTS_STORAGE_KEY] as Snapshot[] | undefined) || [];
}

export async function saveSnapshots(snapshots: Snapshot[]): Promise<void> {
  await updateList<Snapshot>(SNAPSHOTS_STORAGE_KEY, () => snapshots);
}

export async function addSnapshot(
  snapshot: Snapshot,
  maxSnapshots?: number
): Promise<void> {
  await updateList<Snapshot>(SNAPSHOTS_STORAGE_KEY, (existing) => {
    const snapshots = [snapshot, ...existing];
    return typeof maxSnapshots === 'number' && maxSnapshots > 0
      ? snapshots.slice(0, maxSnapshots)
      : snapshots;
  });
}

export async function getSnapshot(id: string): Promise<Snapshot | null> {
  const snapshots = await getSnapshots();
  return snapshots.find((s) => s.id === id) || null;
}

export async function deleteSnapshot(id: string): Promise<void> {
  await updateList<Snapshot>(SNAPSHOTS_STORAGE_KEY, (snapshots) =>
    snapshots.filter((s) => s.id !== id)
  );
}

export async function clearSnapshots(): Promise<void> {
  await saveSnapshots([]);
}

// ---------------------------------------------------------------------------
// Live State CRUD (`live_state` key in chrome.storage.local)
// ---------------------------------------------------------------------------

export async function getLiveState(): Promise<LiveState | null> {
  const result = await chrome.storage.local.get(LIVE_STATE_STORAGE_KEY);
  return (result[LIVE_STATE_STORAGE_KEY] as LiveState | undefined) ?? null;
}

/**
 * Change the Live State atomically. Capture open windows inside `update`, not
 * before it, so an older capture can never replace a newer one. Return undefined
 * to write nothing.
 */
export async function updateLiveState(
  update: (
    current: LiveState | undefined
  ) => LiveState | undefined | Promise<LiveState | undefined>
): Promise<void> {
  await updateValue(LIVE_STATE_STORAGE_KEY, update);
}

export async function saveLiveState(liveState: LiveState): Promise<void> {
  await updateLiveState(() => liveState);
}

export async function clearLiveState(): Promise<void> {
  await withLock(LIVE_STATE_STORAGE_KEY, () =>
    chrome.storage.local.remove(LIVE_STATE_STORAGE_KEY)
  );
}
