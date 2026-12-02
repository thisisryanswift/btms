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

// ---------------------------------------------------------------------------
// Sessions CRUD (`sessions` key in chrome.storage.local)
// ---------------------------------------------------------------------------

export async function getSessions(): Promise<Session[]> {
  const result = await chrome.storage.local.get(SESSIONS_STORAGE_KEY);
  return (result[SESSIONS_STORAGE_KEY] as Session[] | undefined) || [];
}

export async function saveSessions(sessions: Session[]): Promise<void> {
  await chrome.storage.local.set({ [SESSIONS_STORAGE_KEY]: sessions });
}

export async function addSession(session: Session): Promise<void> {
  const sessions = await getSessions();
  sessions.unshift(session);
  await saveSessions(sessions);
}

export async function getSession(id: string): Promise<Session | null> {
  const sessions = await getSessions();
  return sessions.find((s) => s.id === id) || null;
}

export async function updateSession(
  id: string,
  updates: Partial<Session>
): Promise<Session | null> {
  const sessions = await getSessions();
  const index = sessions.findIndex((s) => s.id === id);
  if (index === -1) {
    return null;
  }
  const updated: Session = {
    ...sessions[index],
    ...updates,
    updatedAt: Date.now(),
  };
  sessions[index] = updated;
  await saveSessions(sessions);
  return updated;
}

export async function deleteSession(id: string): Promise<void> {
  const sessions = await getSessions();
  const filtered = sessions.filter((s) => s.id !== id);
  await saveSessions(filtered);
}

// ---------------------------------------------------------------------------
// Snapshots CRUD (`snapshots` key in chrome.storage.local)
// ---------------------------------------------------------------------------

export async function getSnapshots(): Promise<Snapshot[]> {
  const result = await chrome.storage.local.get(SNAPSHOTS_STORAGE_KEY);
  return (result[SNAPSHOTS_STORAGE_KEY] as Snapshot[] | undefined) || [];
}

export async function saveSnapshots(snapshots: Snapshot[]): Promise<void> {
  await chrome.storage.local.set({ [SNAPSHOTS_STORAGE_KEY]: snapshots });
}

export async function addSnapshot(
  snapshot: Snapshot,
  maxSnapshots?: number
): Promise<void> {
  const snapshots = await getSnapshots();
  snapshots.unshift(snapshot);
  const trimmed =
    typeof maxSnapshots === 'number' && maxSnapshots > 0
      ? snapshots.slice(0, maxSnapshots)
      : snapshots;
  await saveSnapshots(trimmed);
}

export async function getSnapshot(id: string): Promise<Snapshot | null> {
  const snapshots = await getSnapshots();
  return snapshots.find((s) => s.id === id) || null;
}

export async function deleteSnapshot(id: string): Promise<void> {
  const snapshots = await getSnapshots();
  const filtered = snapshots.filter((s) => s.id !== id);
  await saveSnapshots(filtered);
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

export async function saveLiveState(liveState: LiveState): Promise<void> {
  await chrome.storage.local.set({ [LIVE_STATE_STORAGE_KEY]: liveState });
}

export async function clearLiveState(): Promise<void> {
  await chrome.storage.local.remove(LIVE_STATE_STORAGE_KEY);
}
