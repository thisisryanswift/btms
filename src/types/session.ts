export interface SessionTab {
  /** Chrome's tab ID when saved. Not unique in a Session: see `savedId`. */
  id: number;
  /** Identifies this saved copy. Storage gives one to every tab of a Session. */
  savedId?: string;
  index: number;
  url: string;
  title: string;
  favicon?: string;
  pinned: boolean;
  active: boolean;
  groupId?: number;
  groupColor?: string;
  groupTitle?: string;
}

export interface SessionWindow {
  id: number;
  focused: boolean;
  incognito: boolean;
  state: 'normal' | 'minimized' | 'maximized' | 'fullscreen';
  tabs: SessionTab[];
}

/**
 * Intentional, user-saved Session (sync-ready under `sessions` key).
 */
export interface Session {
  id: string;
  name: string;
  summary?: string;
  tags: string[];
  windows: SessionWindow[];
  tabCount: number;
  windowCount: number;
  createdAt: number;
  updatedAt: number;
}

export type SnapshotTrigger = 'periodic' | 'window_close' | 'startup';

/**
 * Automatic, machine-local recovery Snapshot (stored under `snapshots` key).
 */
export interface Snapshot {
  id: string;
  trigger: SnapshotTrigger;
  createdAt: number;
  windows: SessionWindow[];
  tabCount: number;
  windowCount: number;
}

/**
 * Continuously updated, debounced browser Live State (stored under `live_state` key).
 */
export interface LiveState {
  windows: SessionWindow[];
  tabCount: number;
  windowCount: number;
  updatedAt: number;
}
