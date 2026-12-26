import type {
  LanguageModelSession,
  LanguageModelCreateOptions,
  LanguageModelAvailability,
} from '../../types/chrome-ai';
import type { SessionTab } from '../../types/session';
import { withTimeout } from '../../lib/timeout';
import { PromptAIProvider, type AIResult, type EnrichmentField } from './SessionAIProvider';

interface CacheEntry {
  data: AIResult<EnrichmentField>;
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
export class ChromeAIService extends PromptAIProvider {
  private static instance: ChromeAIService;
  private model: LanguageModelSession | null = null;
  private isInitialized = false;
  private initializationPromise: Promise<{
    success: boolean;
    model?: LanguageModelSession;
    error?: string;
  }> | null = null;
  private createOptions: LanguageModelCreateOptions = DEFAULT_CREATE_OPTIONS;
  private sessionCache = new Map<string, CacheEntry>();
  private cacheMaxSize = 50;
  private cacheTTL = 5 * 60 * 1000; // 5 minutes

  private constructor() {
    super();
  }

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
  protected async runPrompt(prompt: string): Promise<string> {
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

    try {
      return await withTimeout(
        PROMPT_TIMEOUT_MS,
        (signal) => isolatedSession.prompt(prompt, { signal }),
        new Error('Chrome AI did not respond in time')
      );
    } finally {
      isolatedSession.destroy();
    }
  }

  /**
   * Reuse a recent answer for the same tabs instead of prompting again
   */
  protected async generate<F extends EnrichmentField>(
    field: F,
    tabs: SessionTab[]
  ): Promise<AIResult<F>> {
    const key = JSON.stringify([field, tabs.map((tab) => [tab.title, tab.url])]);
    const cached = this.getCachedResult(key);
    if (cached) {
      return cached as AIResult<F>;
    }

    const result = await super.generate(field, tabs);
    if (result.success) {
      this.setCachedResult(key, result);
    }
    return result;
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

  // Private cache helpers

  private getCachedResult(key: string): CacheEntry['data'] | null {
    const cached = this.sessionCache.get(key);
    if (!cached) return null;

    if (Date.now() - cached.timestamp > this.cacheTTL) {
      this.sessionCache.delete(key);
      return null;
    }

    return cached.data;
  }

  private setCachedResult(key: string, data: CacheEntry['data']): void {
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
