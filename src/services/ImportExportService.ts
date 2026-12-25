import type { Session, SessionTab, SessionWindow } from '../types/session';
import { generatePrefixedSessionId } from '../lib/uuid';
import { getSessions, updateSessions } from '../lib/storage';
import { areWindowSetsEqual } from './recovery/liveState';
import { isSafeUrl } from './sessions/urlValidation';

const VALID_WINDOW_STATES = new Set<SessionWindow['state']>([
  'normal',
  'minimized',
  'maximized',
  'fullscreen',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeTab(rawTab: Record<string, unknown>, tabIndex: number): SessionTab {
  const url = (rawTab.url as string).trim();
  const title =
    typeof rawTab.title === 'string' && rawTab.title.trim().length > 0
      ? rawTab.title.trim()
      : url;

  const sanitized: SessionTab = {
    id: typeof rawTab.id === 'number' && Number.isFinite(rawTab.id) ? rawTab.id : tabIndex + 1,
    index: tabIndex,
    url,
    title,
    pinned: rawTab.pinned === true,
    active: rawTab.active === true,
  };

  if (typeof rawTab.favicon === 'string' && isSafeUrl(rawTab.favicon)) {
    sanitized.favicon = rawTab.favicon.trim();
  }
  if (typeof rawTab.groupId === 'number' && Number.isFinite(rawTab.groupId)) {
    sanitized.groupId = rawTab.groupId;
  }
  if (typeof rawTab.groupColor === 'string' && rawTab.groupColor.trim().length > 0) {
    sanitized.groupColor = rawTab.groupColor.trim();
  }
  if (typeof rawTab.groupTitle === 'string') {
    sanitized.groupTitle = rawTab.groupTitle;
  }

  return sanitized;
}

function sanitizeWindow(rawWindow: Record<string, unknown>, windowIndex: number): SessionWindow {
  const rawTabs = rawWindow.tabs as Record<string, unknown>[];
  const tabs = rawTabs.map((tab, tabIndex) => sanitizeTab(tab, tabIndex));

  const state =
    typeof rawWindow.state === 'string' &&
    VALID_WINDOW_STATES.has(rawWindow.state as SessionWindow['state'])
      ? (rawWindow.state as SessionWindow['state'])
      : 'normal';

  return {
    id:
      typeof rawWindow.id === 'number' && Number.isFinite(rawWindow.id)
        ? rawWindow.id
        : windowIndex + 1,
    focused: rawWindow.focused === true,
    // Lean towards private: a mistyped flag must not make a private window regular
    incognito: Boolean(rawWindow.incognito),
    state,
    tabs,
  };
}

function sanitizeSession(rawSession: Record<string, unknown>, now: number): Session {
  const rawWindows = rawSession.windows as Record<string, unknown>[];
  const windows = rawWindows.map((win, winIndex) => sanitizeWindow(win, winIndex));
  const tabCount = windows.reduce((sum, w) => sum + w.tabs.length, 0);
  const windowCount = windows.length;

  const tags = Array.isArray(rawSession.tags)
    ? rawSession.tags
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
    : [];

  const sanitized: Session = {
    id: generatePrefixedSessionId('import'),
    name: (rawSession.name as string).trim(),
    tags,
    windows,
    tabCount,
    windowCount,
    createdAt: now,
    updatedAt: now,
  };

  if (typeof rawSession.summary === 'string' && rawSession.summary.trim().length > 0) {
    sanitized.summary = rawSession.summary.trim();
  }

  return sanitized;
}

/**
 * Service for importing and exporting session data
 * Uses centralized storage utilities for consistency
 */
export class ImportExportService {
  private static instance: ImportExportService;

  private constructor() {}

  static getInstance(): ImportExportService {
    if (!ImportExportService.instance) {
      ImportExportService.instance = new ImportExportService();
    }
    return ImportExportService.instance;
  }

  /**
   * Export all sessions to JSON string
   */
  async exportSessions(): Promise<string> {
    try {
      const sessions = await getSessions();

      const exportData = {
        version: '1.0.0',
        exportDate: new Date().toISOString(),
        totalSessions: sessions.length,
        sessions: sessions.map((session) => ({
          id: session.id,
          name: session.name,
          summary: session.summary,
          tags: session.tags,
          windows: session.windows,
          tabCount: session.tabCount,
          windowCount: session.windowCount,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
        })),
      };

      return JSON.stringify(exportData, null, 2);
    } catch (error) {
      console.error('❌ Failed to export sessions:', error);
      throw new Error('Failed to export sessions');
    }
  }

  /**
   * Export a single session to JSON string
   */
  async exportSingleSession(sessionId: string): Promise<string> {
    const sessions = await getSessions();
    const session = sessions.find((s) => s.id === sessionId);

    if (!session) {
      throw new Error(`Session ${sessionId} not found`);
    }

    const exportData = {
      version: '1.0.0',
      exportDate: new Date().toISOString(),
      totalSessions: 1,
      sessions: [
        {
          id: session.id,
          name: session.name,
          summary: session.summary,
          tags: session.tags,
          windows: session.windows,
          tabCount: session.tabCount,
          windowCount: session.windowCount,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
        },
      ],
    };

    return JSON.stringify(exportData, null, 2);
  }

  /**
   * Import sessions from JSON string with strict validation, sanitization,
   * count recomputation, and intra-batch deduplication.
   */
  async importSessions(jsonString: string): Promise<{
    imported: number;
    duplicates: number;
    errors: string[];
  }> {
    const result = {
      imported: 0,
      duplicates: 0,
      errors: [] as string[],
    };

    const importData: unknown = JSON.parse(jsonString);

    const validation = this.validateImportData(importData);
    if (!validation.valid) {
      throw new Error(`Invalid import data: ${validation.errors.join(', ')}`);
    }

    const validData = importData as { sessions: Record<string, unknown>[] };

    await updateSessions((existingSessions) => {
      const allSessions: Session[] = [...existingSessions];

      for (const sessionData of validData.sessions) {
        try {
          const now = Date.now();
          const newSession = sanitizeSession(sessionData, now);

          // Deduplicate against BOTH existing sessions AND already-accepted sessions in this batch
          if (this.isDuplicateContent(newSession, allSessions)) {
            result.duplicates++;
            continue;
          }

          allSessions.unshift(newSession);
          result.imported++;
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : 'Unknown error';
          const label = typeof sessionData.name === 'string' ? sessionData.name : 'unknown';
          result.errors.push(`Failed to import "${label}": ${errorMessage}`);
        }
      }

      return allSessions;
    });
    return result;
  }

  /**
   * Validate import data structure (null-safe, strict URL scheme allowlist)
   */
  private validateImportData(data: unknown): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!isRecord(data)) {
      errors.push('Import data must be a valid JSON object');
      return { valid: false, errors };
    }

    if (!Array.isArray(data.sessions)) {
      errors.push('Sessions must be an array');
      return { valid: false, errors };
    }

    if (data.sessions.length === 0) {
      errors.push('No sessions found in import data');
      return { valid: false, errors };
    }

    data.sessions.forEach((session: unknown, index: number) => {
      errors.push(...this.validateSession(session, index));
    });

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  /**
   * Validate individual session structure
   */
  private validateSession(session: unknown, index: number): string[] {
    const errors: string[] = [];

    if (!isRecord(session)) {
      errors.push(`Session ${index + 1}: Must be an object`);
      return errors;
    }

    if (typeof session.name !== 'string' || session.name.trim().length === 0) {
      errors.push(`Session ${index + 1}: Missing or invalid name`);
    }

    if (!Array.isArray(session.windows)) {
      errors.push(`Session ${index + 1}: Windows must be an array`);
    } else {
      session.windows.forEach((win: unknown, windowIndex: number) => {
        if (!isRecord(win)) {
          errors.push(`Session ${index + 1}, Window ${windowIndex + 1}: Must be an object`);
          return;
        }
        if (!Array.isArray(win.tabs)) {
          errors.push(`Session ${index + 1}, Window ${windowIndex + 1}: Tabs must be an array`);
          return;
        }
        win.tabs.forEach((tab: unknown, tabIndex: number) => {
          if (!isRecord(tab)) {
            errors.push(
              `Session ${index + 1}, Window ${windowIndex + 1}, Tab ${tabIndex + 1}: Must be an object`
            );
            return;
          }
          if (typeof tab.url !== 'string' || !isSafeUrl(tab.url)) {
            errors.push(
              `Session ${index + 1}, Window ${windowIndex + 1}, Tab ${tabIndex + 1}: Missing or unsafe URL`
            );
          }
        });
      });
    }

    return errors;
  }

  /**
   * A session is a duplicate if one with the same name (existing or intra-batch)
   * already holds the same URLs, in the same order and windows
   */
  private isDuplicateContent(newSession: Session, existingSessions: Session[]): boolean {
    return existingSessions.some(
      (existing) =>
        existing.name === newSession.name &&
        areWindowSetsEqual(existing.windows, newSession.windows)
    );
  }

  /**
   * Get import/export statistics
   */
  async getStatistics(): Promise<{
    totalSessions: number;
    totalTabs: number;
  }> {
    const sessions = await getSessions();

    return {
      totalSessions: sessions.length,
      totalTabs: sessions.reduce((sum, s) => sum + s.tabCount, 0),
    };
  }
}
