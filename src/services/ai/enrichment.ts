import type { Session } from '../../types/session';
import { getSession, updateSession } from '../../lib/storage';
import { SettingsService } from '../SettingsService';
import { AIService } from './AIService';

export interface EnrichSessionOptions {
  /**
   * Run enrichment even if `settings.ai.autoEnrich` is disabled (e.g. manual re-enrich).
   */
  force?: boolean;
  /**
   * Keep the session's existing name (e.g. when the user explicitly entered a custom name).
   */
  preserveName?: boolean;
}

type Listener = () => void;

const listeners = new Set<Listener>();
const inFlightEnrichments = new Map<string, Promise<Session | null>>();
let enrichingIdsSnapshot: ReadonlySet<string> = new Set<string>();

function notifyListeners(): void {
  listeners.forEach((listener) => listener());
}

function addEnrichingId(sessionId: string): void {
  if (enrichingIdsSnapshot.has(sessionId)) {
    return;
  }
  const next = new Set(enrichingIdsSnapshot);
  next.add(sessionId);
  enrichingIdsSnapshot = next;
  notifyListeners();
}

function removeEnrichingId(sessionId: string): void {
  if (!enrichingIdsSnapshot.has(sessionId)) {
    return;
  }
  const next = new Set(enrichingIdsSnapshot);
  next.delete(sessionId);
  enrichingIdsSnapshot = next;
  notifyListeners();
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Subscribe to changes in the set of currently enriching Session IDs.
 * Compatible with React's `useSyncExternalStore`.
 */
export function subscribeToEnrichingSessions(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Snapshot of all Session IDs currently undergoing background AI Enrichment.
 */
export function getEnrichingSessionIds(): ReadonlySet<string> {
  return enrichingIdsSnapshot;
}

/**
 * Check whether a specific Session is currently undergoing background AI Enrichment.
 */
export function isSessionEnriching(sessionId: string): boolean {
  return enrichingIdsSnapshot.has(sessionId);
}

/**
 * Run non-blocking post-save AI Enrichment for a saved Session (ADR-0002).
 *
 * Safe to invoke fire-and-forget (`void enrichSessionInBackground(session)`):
 * - Respects `settings.ai.autoEnrich` unless `options.force` is true
 * - Tracks per-session loading state for UI badges/spinners
 * - Safely merges updates into `chrome.storage.local` without clobbering
 *   manual user edits or recreating deleted sessions
 * - Never rejects unhandled
 */
export function enrichSessionInBackground(
  session: Session,
  options?: EnrichSessionOptions
): Promise<Session | null> {
  const existing = inFlightEnrichments.get(session.id);
  if (existing) {
    return existing;
  }

  const run = async (): Promise<Session | null> => {
    try {
      if (!options?.force) {
        const settings = await SettingsService.getInstance().getSettings();
        if (!settings.ai.autoEnrich) {
          return null;
        }
      }

      addEnrichingId(session.id);

      const allTabs = session.windows.flatMap((window) => window.tabs);
      const enriched = await AIService.getInstance().enrichSession(allTabs);

      const latest = await getSession(session.id);
      if (!latest) {
        return null;
      }

      const updates: Partial<Session> = {};

      if (!options?.preserveName && latest.name === session.name && enriched.name) {
        updates.name = enriched.name;
      }

      if (latest.summary === session.summary && enriched.summary) {
        updates.summary = enriched.summary;
      }

      if (arraysEqual(latest.tags, session.tags) && enriched.tags.length > 0) {
        updates.tags = enriched.tags;
      }

      if (Object.keys(updates).length === 0) {
        return latest;
      }

      return await updateSession(session.id, updates);
    } catch (error) {
      console.error('❌ Background AI enrichment failed:', error);
      return null;
    } finally {
      removeEnrichingId(session.id);
      inFlightEnrichments.delete(session.id);
    }
  };

  const promise = run();
  inFlightEnrichments.set(session.id, promise);
  return promise;
}
