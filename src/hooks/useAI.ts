import { useMutation } from '@tanstack/react-query';
import { AIService } from '../services/ai/AIService';
import type { SessionTab } from '../types/session';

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
