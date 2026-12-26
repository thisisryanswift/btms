import type { Session, Snapshot, SnapshotTrigger } from '../../types/session';
import type { BTMSSettings } from '../../types/settings';
import {
  addSession,
  addSnapshot,
  getSnapshot,
  getSnapshots,
  updateLiveState,
} from '../../lib/storage';
import { generateSessionId, generateSnapshotId } from '../../lib/uuid';
import { SettingsService } from '../SettingsService';
import { enrichSessionInBackground } from '../ai/enrichment';
import { captureAllWindows } from '../sessions/capture';
import { generateFallbackSessionName } from '../sessions/operations';
import {
  restoreSession,
  type RestoreSessionOptions,
  type RestoreSessionResult,
} from '../sessions/restore';
import {
  areWindowSetsEqual,
  captureLiveState,
  extractClosedWindowFromLiveState,
  hasMeaningfulTabs,
} from './liveState';

export const SNAPSHOT_ALARM_NAME = 'snapshot-periodic';

export interface PromoteSnapshotOptions {
  name?: string;
  tags?: string[];
  /**
   * Whether to trigger non-blocking post-save AI Enrichment (defaults to true).
   */
  enrich?: boolean;
}

function buildSnapshot(
  trigger: SnapshotTrigger,
  windows: Snapshot['windows'],
  tabCount: number,
  windowCount: number
): Snapshot {
  return {
    id: generateSnapshotId(),
    trigger,
    createdAt: Date.now(),
    windows,
    tabCount,
    windowCount,
  };
}

/**
 * Synchronize the periodic snapshot chrome.alarm with current settings.
 */
export async function syncSnapshotAlarm(settingsOverride?: BTMSSettings): Promise<void> {
  const settings = settingsOverride ?? (await SettingsService.getInstance().getSettings());
  const { enabled, intervalMinutes } = settings.snapshots;

  if (enabled) {
    // Recreating the alarm restarts its countdown, so leave a matching one alone
    const existing = await chrome.alarms.get(SNAPSHOT_ALARM_NAME);
    if (existing?.periodInMinutes === intervalMinutes) {
      return;
    }
  }

  await chrome.alarms.clear(SNAPSHOT_ALARM_NAME);
  if (!enabled) {
    return;
  }

  await chrome.alarms.create(SNAPSHOT_ALARM_NAME, {
    delayInMinutes: intervalMinutes,
    periodInMinutes: intervalMinutes,
  });
}

/**
 * Handle `chrome.windows.onRemoved`:
 * Look up the closed window in `live_state`, remove it from `live_state`,
 * and if it has meaningful tabs (not just a single blank/new tab),
 * save it as a `window_close` Snapshot (ADR-0001).
 */
export async function handleWindowRemoved(windowId: number): Promise<Snapshot | null> {
  const [closedWindow, settings] = await Promise.all([
    extractClosedWindowFromLiveState(windowId),
    SettingsService.getInstance().getSettings(),
  ]);

  if (!settings.snapshots.enabled) {
    return null;
  }

  if (!closedWindow || !hasMeaningfulTabs([closedWindow])) {
    return null;
  }

  const snapshot = buildSnapshot(
    'window_close',
    [closedWindow],
    closedWindow.tabs.length,
    1
  );

  await addSnapshot(snapshot, settings.snapshots.maxSnapshots);
  return snapshot;
}

/**
 * Handle `chrome.runtime.onStartup` (browser launch ONLY, never SW wake-ups):
 * Promote the previous run's `live_state` into a `startup` Snapshot if it has
 * meaningful tabs and is not identical to the latest Snapshot, then refresh
 * `live_state` and sync the periodic alarm.
 */
export async function handleBrowserStartup(): Promise<Snapshot | null> {
  const settings = await SettingsService.getInstance().getSettings();
  let createdSnapshot: Snapshot | null = null;

  // Hold the Live State throughout, so nothing replaces it before it is promoted
  await updateLiveState(async (priorLiveState) => {
    if (
      settings.snapshots.enabled &&
      priorLiveState &&
      hasMeaningfulTabs(priorLiveState.windows)
    ) {
      const [latest] = await getSnapshots();

      if (!latest || !areWindowSetsEqual(priorLiveState.windows, latest.windows)) {
        createdSnapshot = buildSnapshot(
          'startup',
          priorLiveState.windows,
          priorLiveState.tabCount,
          priorLiveState.windowCount
        );
        await addSnapshot(createdSnapshot, settings.snapshots.maxSnapshots);
      }
    }

    return captureLiveState(settings);
  });
  await syncSnapshotAlarm(settings);

  return createdSnapshot;
}

/**
 * Handle periodic snapshot alarm (`chrome.alarms.onAlarm`):
 * Await settings, capture open windows, skip if tab URLs match the latest
 * Snapshot (diff-deduped), save with `trigger: 'periodic'`, and enforce
 * rolling cap `settings.snapshots.maxSnapshots`.
 */
export async function capturePeriodicSnapshot(): Promise<Snapshot | null> {
  const settings = await SettingsService.getInstance().getSettings();
  if (!settings.snapshots.enabled) {
    return null;
  }

  const captured = await captureAllWindows({
    excludeIncognito: !settings.privacy.saveIncognito,
    excludeUrls: settings.privacy.excludeUrls,
    includeGroups: true,
  });

  if (!hasMeaningfulTabs(captured.windows)) {
    return null;
  }

  const snapshots = await getSnapshots();
  const latest = snapshots[0];
  if (latest && areWindowSetsEqual(captured.windows, latest.windows)) {
    return null;
  }

  const snapshot = buildSnapshot(
    'periodic',
    captured.windows,
    captured.tabCount,
    captured.windowCount
  );

  await addSnapshot(snapshot, settings.snapshots.maxSnapshots);
  return snapshot;
}

/**
 * Promote a Snapshot to an intentional Session:
 * Copies windows/tabs into `sessions` with a new UUID and triggers optional
 * async AI Enrichment via `enrichSessionInBackground` (ADR-0002).
 */
export async function promoteSnapshotToSession(
  snapshotId: string,
  options: PromoteSnapshotOptions = {}
): Promise<Session> {
  const snapshot = await getSnapshot(snapshotId);
  if (!snapshot) {
    throw new Error(`Snapshot ${snapshotId} not found`);
  }

  const now = Date.now();
  const windows = structuredClone(snapshot.windows);
  const trimmedName = options.name?.trim();

  const session: Session = {
    id: generateSessionId(),
    name: trimmedName || generateFallbackSessionName(windows, now),
    tags: options.tags ? [...options.tags] : [],
    windows,
    tabCount: snapshot.tabCount,
    windowCount: snapshot.windowCount,
    createdAt: now,
    updatedAt: now,
  };

  await addSession(session);

  if (options.enrich !== false) {
    void enrichSessionInBackground(session, {
      preserveName: Boolean(trimmedName),
    });
  }

  return session;
}

/**
 * Restore a Snapshot's windows and tabs directly without promoting it to a Session.
 */
export async function restoreSnapshotById(
  snapshotId: string,
  options: RestoreSessionOptions = {}
): Promise<RestoreSessionResult> {
  const snapshot = await getSnapshot(snapshotId);
  if (!snapshot) {
    throw new Error(`Snapshot ${snapshotId} not found`);
  }

  const tempSession: Session = {
    id: snapshot.id,
    name: generateFallbackSessionName(snapshot.windows, snapshot.createdAt),
    tags: [],
    windows: snapshot.windows,
    tabCount: snapshot.tabCount,
    windowCount: snapshot.windowCount,
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.createdAt,
  };

  return restoreSession(tempSession, options);
}
