import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import {
  enrichSessionInBackground,
  isSessionEnriching,
  getEnrichingSessionIds,
  subscribeToEnrichingSessions,
} from '../services/ai/enrichment';
import { useEnrichingSessionIds, useIsSessionEnriching } from '../hooks/useAI';
import { DEFAULT_SETTINGS, type BTMSSettings } from '../types/settings';
import type { Session } from '../types/session';

const { mockAIService, mockSettingsService, mockStorage } = vi.hoisted(() => ({
  mockAIService: {
    enrichSession: vi.fn(),
  },
  mockSettingsService: {
    getSettings: vi.fn(),
  },
  mockStorage: {
    getSession: vi.fn(),
    updateSession: vi.fn(),
  },
}));

vi.mock('../services/ai/AIService', () => ({
  AIService: {
    getInstance: () => mockAIService,
  },
}));

vi.mock('../services/SettingsService', () => ({
  SettingsService: {
    getInstance: () => mockSettingsService,
  },
}));

vi.mock('../lib/storage', () => ({
  getSession: (...args: unknown[]) => mockStorage.getSession(...args),
  updateSession: (...args: unknown[]) => mockStorage.updateSession(...args),
}));

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'session-1',
    name: 'GitHub',
    tags: ['github'],
    windows: [
      {
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 10,
            index: 0,
            url: 'https://github.com/org/repo',
            title: 'PR #42 - Refactor AI',
            pinned: false,
            active: true,
          },
        ],
      },
    ],
    tabCount: 1,
    windowCount: 1,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

function makeSettings(autoEnrich = true): BTMSSettings {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.ai.autoEnrich = autoEnrich;
  return settings;
}

describe('Background AI Enrichment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSettingsService.getSettings.mockResolvedValue(makeSettings(true));
  });

  it('tracks per-session enriching state and updates storage once AI resolves', async () => {
    const session = makeSession();
    let resolveAI!: (value: {
      name: string;
      summary: string;
      tags: string[];
      aiType: 'chrome';
    }) => void;

    mockAIService.enrichSession.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAI = resolve;
        })
    );
    mockStorage.getSession.mockResolvedValue(session);
    mockStorage.updateSession.mockImplementation(async (_id, updates) => ({
      ...session,
      ...updates,
      updatedAt: 2_000,
    }));

    const notifications = vi.fn();
    const unsubscribe = subscribeToEnrichingSessions(notifications);

    const enrichmentPromise = enrichSessionInBackground(session);

    // Wait a tick for settings check to pass and enrichment to start
    await waitFor(() => {
      expect(isSessionEnriching(session.id)).toBe(true);
    });
    expect(getEnrichingSessionIds().has(session.id)).toBe(true);
    expect(notifications).toHaveBeenCalled();

    resolveAI({
      name: 'AI Refactor PR Review',
      summary: 'Reviewing PR #42 on GitHub',
      tags: ['github', 'refactor', 'ai'],
      aiType: 'chrome',
    });

    const updated = await enrichmentPromise;

    expect(isSessionEnriching(session.id)).toBe(false);
    expect(getEnrichingSessionIds().has(session.id)).toBe(false);
    expect(mockStorage.updateSession).toHaveBeenCalledWith(session.id, {
      name: 'AI Refactor PR Review',
      summary: 'Reviewing PR #42 on GitHub',
      tags: ['github', 'refactor', 'ai'],
    });
    expect(updated?.name).toBe('AI Refactor PR Review');

    unsubscribe();
  });

  it('skips enrichment when settings.ai.autoEnrich is false unless force is true', async () => {
    mockSettingsService.getSettings.mockResolvedValue(makeSettings(false));
    const session = makeSession();

    const skipped = await enrichSessionInBackground(session);
    expect(skipped).toBeNull();
    expect(mockAIService.enrichSession).not.toHaveBeenCalled();

    mockAIService.enrichSession.mockResolvedValue({
      name: 'Forced Name',
      summary: 'Forced Summary',
      tags: ['forced'],
      aiType: 'fallback',
    });
    mockStorage.getSession.mockResolvedValue(session);
    mockStorage.updateSession.mockResolvedValue({ ...session, name: 'Forced Name' });

    const forced = await enrichSessionInBackground(session, { force: true });
    expect(forced?.name).toBe('Forced Name');
    expect(mockAIService.enrichSession).toHaveBeenCalledTimes(1);
  });

  it('does not update storage if the session was deleted while AI was running', async () => {
    const session = makeSession({ id: 'session-deleted' });
    mockAIService.enrichSession.mockResolvedValue({
      name: 'Should Not Save',
      summary: 'Summary',
      tags: ['tag'],
      aiType: 'chrome',
    });
    mockStorage.getSession.mockResolvedValue(null);

    const result = await enrichSessionInBackground(session);

    expect(result).toBeNull();
    expect(mockStorage.updateSession).not.toHaveBeenCalled();
    expect(isSessionEnriching(session.id)).toBe(false);
  });

  it('preserves user manual rename that happened while AI enrichment was in flight', async () => {
    const original = makeSession({ id: 'session-renamed', name: 'Fallback Name' });
    const manuallyRenamed = { ...original, name: 'My Custom Name' };

    mockAIService.enrichSession.mockResolvedValue({
      name: 'AI Generated Name',
      summary: 'AI Summary',
      tags: ['ai', 'dev'],
      aiType: 'chrome',
    });
    mockStorage.getSession.mockResolvedValue(manuallyRenamed);
    mockStorage.updateSession.mockImplementation(async (_id, updates) => ({
      ...manuallyRenamed,
      ...updates,
    }));

    const result = await enrichSessionInBackground(original);

    expect(mockStorage.updateSession).toHaveBeenCalledWith('session-renamed', {
      summary: 'AI Summary',
      tags: ['ai', 'dev'],
    });
    expect(result?.name).toBe('My Custom Name');
  });

  it('preserves name when preserveName option is true', async () => {
    const session = makeSession({ id: 'session-custom', name: 'User Provided Name' });

    mockAIService.enrichSession.mockResolvedValue({
      name: 'AI Name',
      summary: 'AI Summary',
      tags: ['dev'],
      aiType: 'local',
    });
    mockStorage.getSession.mockResolvedValue(session);
    mockStorage.updateSession.mockImplementation(async (_id, updates) => ({
      ...session,
      ...updates,
    }));

    await enrichSessionInBackground(session, { preserveName: true });

    expect(mockStorage.updateSession).toHaveBeenCalledWith('session-custom', {
      summary: 'AI Summary',
      tags: ['dev'],
    });
  });

  it('cleans up enriching state and resolves null when AI throws', async () => {
    const session = makeSession({ id: 'session-error' });
    mockAIService.enrichSession.mockRejectedValue(new Error('Unexpected crash'));

    const result = await enrichSessionInBackground(session);

    expect(result).toBeNull();
    expect(isSessionEnriching(session.id)).toBe(false);
  });

  it('exposes reactive per-session loading state via React hooks', async () => {
    const session = makeSession({ id: 'session-hook' });
    let resolveAI!: (value: {
      name: string;
      summary: string;
      tags: string[];
      aiType: 'chrome';
    }) => void;

    mockAIService.enrichSession.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAI = resolve;
        })
    );
    mockStorage.getSession.mockResolvedValue(session);
    mockStorage.updateSession.mockResolvedValue(session);

    const { result: idsHook } = renderHook(() => useEnrichingSessionIds());
    const { result: singleHook } = renderHook(() => useIsSessionEnriching('session-hook'));

    expect(singleHook.current).toBe(false);
    expect(idsHook.current.has('session-hook')).toBe(false);

    let promise!: Promise<Session | null>;
    act(() => {
      promise = enrichSessionInBackground(session);
    });

    await waitFor(() => {
      expect(singleHook.current).toBe(true);
      expect(idsHook.current.has('session-hook')).toBe(true);
    });

    await act(async () => {
      resolveAI({
        name: 'Done',
        summary: 'Summary',
        tags: ['done'],
        aiType: 'chrome',
      });
      await promise;
    });

    expect(singleHook.current).toBe(false);
    expect(idsHook.current.has('session-hook')).toBe(false);
  });
});
