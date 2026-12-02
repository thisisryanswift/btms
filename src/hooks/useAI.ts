import { useSyncExternalStore } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AIService } from '../services/ai/AIService';
import {
  enrichSessionInBackground,
  getEnrichingSessionIds,
  subscribeToEnrichingSessions,
  type EnrichSessionOptions,
} from '../services/ai/enrichment';
import type { Session, SessionTab } from '../types/session';

/**
 * Hook to generate AI session name
 */
export function useGenerateSessionName() {
  return useMutation({
    mutationFn: async (tabs: SessionTab[]) => {
      const aiService = AIService.getInstance();
      return aiService.generateSessionName(tabs);
    },
  });
}

/**
 * Hook to generate AI session summary
 */
export function useGenerateSessionSummary() {
  return useMutation({
    mutationFn: async (tabs: SessionTab[]) => {
      const aiService = AIService.getInstance();
      return aiService.generateSessionSummary(tabs);
    },
  });
}

/**
 * Hook to generate AI session tags
 */
export function useGenerateSessionTags() {
  return useMutation({
    mutationFn: async (tabs: SessionTab[]) => {
      const aiService = AIService.getInstance();
      return aiService.generateSessionTags(tabs);
    },
  });
}

/**
 * Combined hook for all AI generation features
 * Provides a convenient way to generate name, summary, and tags in one call
 */
export function useAIGeneration() {
  const generateName = useGenerateSessionName();
  const generateSummary = useGenerateSessionSummary();
  const generateTags = useGenerateSessionTags();

  return {
    generateName,
    generateSummary,
    generateTags,
    isGenerating: generateName.isPending || generateSummary.isPending || generateTags.isPending,
  };
}

/**
 * Reactive set of Session IDs currently undergoing background AI Enrichment.
 */
export function useEnrichingSessionIds(): ReadonlySet<string> {
  return useSyncExternalStore(
    subscribeToEnrichingSessions,
    getEnrichingSessionIds,
    getEnrichingSessionIds
  );
}

/**
 * Check whether a specific Session is currently undergoing background AI Enrichment.
 */
export function useIsSessionEnriching(sessionId: string): boolean {
  const enrichingIds = useEnrichingSessionIds();
  return enrichingIds.has(sessionId);
}

/**
 * Hook for triggering non-blocking AI Enrichment and observing per-session loading state.
 */
export function useSessionEnrichment() {
  const enrichingSessionIds = useEnrichingSessionIds();

  return {
    enrichSession: (session: Session, options?: EnrichSessionOptions) =>
      enrichSessionInBackground(session, options),
    enrichingSessionIds,
    isSessionEnriching: (sessionId: string) => enrichingSessionIds.has(sessionId),
  };
}
