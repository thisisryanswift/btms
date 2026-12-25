import type {
  LanguageModelSession,
  LanguageModelCreateOptions,
  LanguageModelAvailability,
} from '../../types/chrome-ai';
import type { SessionTab } from '../../types/session';
import {
  buildSessionNamePrompt,
  buildSessionSummaryPrompt,
  buildSessionTagsPrompt,
  cleanSessionName,
  cleanSessionSummary,
  cleanSessionTags,
  extractRelevantTabInfo,
} from './prompts';

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const PROMPT_TIMEOUT_MS = 30 * 1000;

const DEFAULT_CREATE_OPTIONS: LanguageModelCreateOptions = {
  expectedInputLanguages: ['en'],
  expectedOutputLanguages: ['en'],
  temperature: 0.3,
  topK: 2,
};

/**
 * Service for Chrome Built-in AI (Gemini Nano) operations.
 * Uses stateless per-request sessions (cloned from a clean base session or created fresh and destroyed)
 * so unrelated prompts never bleed context or overflow quota.
 */
export class ChromeAIService {
  private static instance: ChromeAIService;
  private model: LanguageModelSession | null = null;
  private isInitialized = false;
  private initializationPromise: Promise<{
    success: boolean;
    model?: LanguageModelSession;
    error?: string;
  }> | null = null;
  private createOptions: LanguageModelCreateOptions = DEFAULT_CREATE_OPTIONS;
  private sessionCache = new Map<string, CacheEntry<unknown>>();
  private cacheMaxSize = 50;
  private cacheTTL = 5 * 60 * 1000; // 5 minutes

  private constructor() {}

  static getInstance(): ChromeAIService {
    if (!ChromeAIService.instance) {
      ChromeAIService.instance = new ChromeAIService();
    }
    return ChromeAIService.instance;
  }

  /**
   * Check if Chrome Built-in AI is available
   */
  async checkAvailability(): Promise<{
    available: boolean;
    status: LanguageModelAvailability;
    apiExists: boolean;
    reason?: string;
  }> {
    if (typeof LanguageModel === 'undefined') {
      return {
        available: false,
        status: 'no',
        apiExists: false,
        reason:
          'LanguageModel API not available. Make sure Chrome AI is enabled in chrome://flags/',
      };
    }

    try {
      const status = await LanguageModel.availability();
      const isAvailable = status === 'available' || status === 'readily';

      return {
        available: isAvailable,
        status,
        apiExists: true,
        reason: isAvailable ? 'Chrome AI is ready to use' : `AI status: ${status}`,
      };
    } catch (error) {
      console.error('❌ Error checking Chrome AI availability:', error);
      return {
        available: false,
        status: 'no',
        apiExists: true,
        reason: `Error checking availability: ${error}`,
      };
    }
  }

  /**
   * Initialize the base AI model with a concurrency guard
   */
  async initialize(options?: LanguageModelCreateOptions): Promise<{
    success: boolean;
    model?: LanguageModelSession;
    error?: string;
  }> {
    if (this.isInitialized && this.model) {
      return { success: true, model: this.model };
    }

    if (this.initializationPromise) {
      return this.initializationPromise;
    }

    this.initializationPromise = this.performInitialize(options);
    try {
      return await this.initializationPromise;
    } finally {
      this.initializationPromise = null;
    }
  }

  private async performInitialize(options?: LanguageModelCreateOptions): Promise<{
    success: boolean;
    model?: LanguageModelSession;
    error?: string;
  }> {
    const availability = await this.checkAvailability();
    if (!availability.available) {
      return {
        success: false,
        error: availability.reason || 'Chrome AI not available',
      };
    }

    try {
      const mergedOptions: LanguageModelCreateOptions = {
        ...DEFAULT_CREATE_OPTIONS,
        ...options,
      };
      this.createOptions = mergedOptions;

      const model = await LanguageModel.create(mergedOptions);
      this.model = model;
      this.isInitialized = true;

      return { success: true, model };
    } catch (error) {
      console.error('❌ Failed to initialize Chrome AI model:', error);
      return {
        success: false,
        error: `Model initialization failed: ${error}`,
      };
    }
  }

  /**
   * Execute a single prompt in an isolated session (cloned from base or freshly created)
   * and always destroy it afterward to prevent multi-turn context accumulation.
   * Aborts if the model does not answer in time, so callers can use the fallback.
   */
  private async executeIsolatedPrompt(prompt: string): Promise<string> {
    if (!this.model) {
      const initResult = await this.initialize();
      if (!initResult.success || !initResult.model) {
        throw new Error(initResult.error || 'Failed to initialize AI model');
      }
    }

    const baseSession = this.model!;
    const isolatedSession =
      typeof baseSession.clone === 'function'
        ? await baseSession.clone()
        : await LanguageModel.create(this.createOptions);

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new Error('Chrome AI did not respond in time')),
      PROMPT_TIMEOUT_MS
    );
    try {
      return await isolatedSession.prompt(prompt, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
      isolatedSession.destroy();
    }
  }

  /**
   * Generate a name for a session based on its tabs
   */
  async generateSessionName(tabs: SessionTab[]): Promise<{
    success: boolean;
    name?: string;
    error?: string;
  }> {
    const tabInfo = extractRelevantTabInfo(tabs, 10);
    if (tabInfo.length === 0) {
      return {
        success: false,
        error: 'No relevant tabs to analyze',
      };
    }

    const cacheKey = this.generateCacheKey('sessionName', tabInfo);
    const cachedResult = this.getCachedResult<{
      success: boolean;
      name?: string;
      error?: string;
    }>(cacheKey);
    if (cachedResult) {
      return cachedResult;
    }

    try {
      const prompt = buildSessionNamePrompt(tabInfo);
      const response = await this.executeIsolatedPrompt(prompt);
      const name = cleanSessionName(response);

      if (!name) {
        return {
          success: false,
          error: 'Empty or invalid AI response for session name',
        };
      }

      const result = { success: true, name };
      this.setCachedResult(cacheKey, result);
      return result;
    } catch (error) {
      console.error('❌ Failed to generate session name:', error);
      return {
        success: false,
        error: `Name generation failed: ${error}`,
      };
    }
  }

  /**
   * Generate a summary for a session
   */
  async generateSessionSummary(tabs: SessionTab[]): Promise<{
    success: boolean;
    summary?: string;
    error?: string;
  }> {
    const tabData = extractRelevantTabInfo(tabs, 20);
    if (tabData.length === 0) {
      return {
        success: false,
        error: 'No relevant tabs to analyze',
      };
    }

    const cacheKey = this.generateCacheKey('sessionSummary', tabData);
    const cachedResult = this.getCachedResult<{
      success: boolean;
      summary?: string;
      error?: string;
    }>(cacheKey);
    if (cachedResult) {
      return cachedResult;
    }

    try {
      const prompt = buildSessionSummaryPrompt(tabData);
      const response = await this.executeIsolatedPrompt(prompt);
      const summary = cleanSessionSummary(response);

      if (!summary) {
        return {
          success: false,
          error: 'Empty or invalid AI response for session summary',
        };
      }

      const result = { success: true, summary };
      this.setCachedResult(cacheKey, result);
      return result;
    } catch (error) {
      console.error('❌ Failed to generate session summary:', error);
      return {
        success: false,
        error: `Summary generation failed: ${error}`,
      };
    }
  }

  /**
   * Generate suggested tags for a session
   */
  async generateSessionTags(tabs: SessionTab[]): Promise<{
    success: boolean;
    tags?: string[];
    error?: string;
  }> {
    const tabData = extractRelevantTabInfo(tabs, 10);
    if (tabData.length === 0) {
      return {
        success: false,
        error: 'No relevant tabs to analyze',
      };
    }

    const cacheKey = this.generateCacheKey('sessionTags', tabData);
    const cachedResult = this.getCachedResult<{
      success: boolean;
      tags?: string[];
      error?: string;
    }>(cacheKey);
    if (cachedResult) {
      return cachedResult;
    }

    try {
      const prompt = buildSessionTagsPrompt(tabData);
      const response = await this.executeIsolatedPrompt(prompt);
      const tags = cleanSessionTags(response);

      if (tags.length === 0) {
        return {
          success: false,
          error: 'Empty or invalid AI response for session tags',
        };
      }

      const result = { success: true, tags };
      this.setCachedResult(cacheKey, result);
      return result;
    } catch (error) {
      console.error('❌ Failed to generate session tags:', error);
      return {
        success: false,
        error: `Tags generation failed: ${error}`,
      };
    }
  }

  /**
   * Get model usage statistics
   */
  getUsageStats(): { inputUsage: number; inputQuota: number } | null {
    if (!this.model) return null;

    return {
      inputUsage: this.model.inputUsage,
      inputQuota: this.model.inputQuota,
    };
  }

  /**
   * Cleanup resources
   */
  destroy(): void {
    if (this.model) {
      this.model.destroy();
      this.model = null;
    }
    this.isInitialized = false;
    this.initializationPromise = null;
  }

  /**
   * Clear cache
   */
  clearCache(): void {
    this.sessionCache.clear();
  }

  /**
   * Get cache statistics
   */
  getCacheStats(): { size: number; maxSize: number; ttlMinutes: number } {
    return {
      size: this.sessionCache.size,
      maxSize: this.cacheMaxSize,
      ttlMinutes: this.cacheTTL / (60 * 1000),
    };
  }

  // Private cache helpers

  private generateCacheKey(type: string, data: unknown): string {
    const hash = this.simpleHash(JSON.stringify({ type, data }));
    return `${type}_${hash}`;
  }

  private simpleHash(str: string): string {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return Math.abs(hash).toString(36);
  }

  private getCachedResult<T>(key: string): T | null {
    const cached = this.sessionCache.get(key);
    if (!cached) return null;

    if (Date.now() - cached.timestamp > this.cacheTTL) {
      this.sessionCache.delete(key);
      return null;
    }

    return cached.data as T;
  }

  private setCachedResult<T>(key: string, data: T): void {
    if (this.sessionCache.size >= this.cacheMaxSize) {
      const oldestKey = this.sessionCache.keys().next().value;
      if (oldestKey) {
        this.sessionCache.delete(oldestKey);
      }
    }

    this.sessionCache.set(key, {
      data,
      timestamp: Date.now(),
    });
  }
}
