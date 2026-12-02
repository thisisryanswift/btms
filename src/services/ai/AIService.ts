import { ChromeAIService } from './ChromeAIService';
import { OpenAICompatibleAIService } from './OpenAICompatibleAIService';
import { FallbackAIService } from './FallbackAIService';
import { SettingsService } from '../SettingsService';
import type { SessionTab } from '../../types/session';
import type { BTMSSettings } from '../../types/settings';

export type AIProviderType = BTMSSettings['ai']['provider'];

export interface SessionEnrichmentResult {
  name: string;
  summary: string;
  tags: string[];
  aiType: AIProviderType;
}

/**
 * Unified AI service that routes requests to the user-configured provider
 * (`chrome` | `local` | `fallback`) with automatic fallback to deterministic rules.
 */
export class AIService {
  private static instance: AIService;
  private chromeAI: ChromeAIService;
  private localAI: OpenAICompatibleAIService;
  private fallbackAI: FallbackAIService;

  private activeProvider: AIProviderType = 'fallback';
  private configuredProvider: AIProviderType | null = null;
  private isInitialized = false;
  private initializationPromise: Promise<void> | null = null;

  private constructor() {
    this.chromeAI = ChromeAIService.getInstance();
    this.localAI = OpenAICompatibleAIService.getInstance();
    this.fallbackAI = FallbackAIService.getInstance();
  }

  static getInstance(): AIService {
    if (!AIService.instance) {
      AIService.instance = new AIService();
    }
    return AIService.instance;
  }

  /**
   * Initialize the AI service according to `settings.ai.provider`.
   * Re-initializes automatically if the configured provider changed since last init.
   */
  async initialize(): Promise<{
    success: boolean;
    aiType: AIProviderType;
    reason?: string;
  }> {
    const desiredProvider = await this.getConfiguredProvider();

    if (this.isInitialized && this.configuredProvider === desiredProvider) {
      return {
        success: true,
        aiType: this.activeProvider,
        reason: 'Already initialized',
      };
    }

    if (this.initializationPromise && this.configuredProvider === desiredProvider) {
      await this.initializationPromise;
      return {
        success: true,
        aiType: this.activeProvider,
        reason: 'Already initialized',
      };
    }

    this.configuredProvider = desiredProvider;
    this.isInitialized = false;
    this.initializationPromise = this.performInitialization(desiredProvider);

    try {
      await this.initializationPromise;
    } finally {
      this.initializationPromise = null;
    }

    return {
      success: true,
      aiType: this.activeProvider,
      reason: this.getProviderReason(this.activeProvider),
    };
  }

  private async getConfiguredProvider(): Promise<AIProviderType> {
    try {
      const settings = await SettingsService.getInstance().getSettings();
      return settings.ai.provider;
    } catch {
      return 'chrome';
    }
  }

  private async performInitialization(desiredProvider: AIProviderType): Promise<void> {
    if (desiredProvider === 'fallback') {
      this.activeProvider = 'fallback';
      this.isInitialized = true;
      return;
    }

    if (desiredProvider === 'local') {
      try {
        const localAvailability = await this.localAI.checkAvailability();
        if (localAvailability.available) {
          this.activeProvider = 'local';
          this.isInitialized = true;
          return;
        }
      } catch (error) {
        console.error('❌ Error checking local AI endpoint:', error);
      }
      this.activeProvider = 'fallback';
      this.isInitialized = true;
      return;
    }

    // Default: 'chrome'
    try {
      const chromeAvailability = await this.chromeAI.checkAvailability();
      if (chromeAvailability.available) {
        const chromeInit = await this.chromeAI.initialize();
        if (chromeInit.success) {
          this.activeProvider = 'chrome';
          this.isInitialized = true;
          return;
        }
      }
    } catch (error) {
      console.error('❌ Error during Chrome AI initialization:', error);
    }

    this.activeProvider = 'fallback';
    this.isInitialized = true;
  }

  private getProviderReason(provider: AIProviderType): string {
    switch (provider) {
      case 'chrome':
        return 'Chrome Built-in AI available';
      case 'local':
        return 'Local OpenAI-compatible endpoint available';
      case 'fallback':
        return 'Using fallback AI';
    }
  }

  /**
   * Deduplicated provider dispatch with automatic fallback and emergency recovery.
   */
  private async runWithFallback<V>(options: {
    runChrome: () => Promise<{ success: boolean; value?: V; error?: string }>;
    runLocal: () => Promise<{ success: boolean; value?: V; error?: string }>;
    runFallback: () => Promise<{ success: boolean; value?: V; error?: string }>;
    isValid: (value: V | undefined) => value is V;
    emergencyValue: () => V;
  }): Promise<{ value: V; aiType: AIProviderType }> {
    await this.initialize();

    const tryPrimary = async (
      provider: 'chrome' | 'local',
      runner: () => Promise<{ success: boolean; value?: V; error?: string }>
    ): Promise<{ value: V; aiType: AIProviderType } | null> => {
      try {
        const res = await runner();
        if (res.success && options.isValid(res.value)) {
          return { value: res.value, aiType: provider };
        }
      } catch (error) {
        console.warn(`⚠️ ${provider} AI call failed, falling back:`, error);
      }
      return null;
    };

    if (this.activeProvider === 'chrome') {
      const primary = await tryPrimary('chrome', options.runChrome);
      if (primary) return primary;
    } else if (this.activeProvider === 'local') {
      const primary = await tryPrimary('local', options.runLocal);
      if (primary) return primary;
    }

    try {
      const fallbackRes = await options.runFallback();
      if (fallbackRes.success && options.isValid(fallbackRes.value)) {
        return { value: fallbackRes.value, aiType: 'fallback' };
      }
    } catch (error) {
      console.error('❌ Fallback AI call failed:', error);
    }

    return { value: options.emergencyValue(), aiType: 'fallback' };
  }

  /**
   * Generate session name using configured provider with automatic fallback
   */
  async generateSessionName(tabs: SessionTab[]): Promise<{
    success: boolean;
    name?: string;
    aiType?: AIProviderType;
    error?: string;
  }> {
    const { value, aiType } = await this.runWithFallback<string>({
      runChrome: async () => {
        const res = await this.chromeAI.generateSessionName(tabs);
        return { success: res.success, value: res.name, error: res.error };
      },
      runLocal: async () => {
        const res = await this.localAI.generateSessionName(tabs);
        return { success: res.success, value: res.name, error: res.error };
      },
      runFallback: async () => {
        const res = await this.fallbackAI.generateSessionName(tabs);
        return { success: res.success, value: res.name, error: res.error };
      },
      isValid: (v): v is string => typeof v === 'string' && v.trim().length > 0,
      emergencyValue: () => this.generateEmergencyName(tabs),
    });

    return { success: true, name: value, aiType };
  }

  /**
   * Generate session summary using configured provider with automatic fallback
   */
  async generateSessionSummary(tabs: SessionTab[]): Promise<{
    success: boolean;
    summary?: string;
    aiType?: AIProviderType;
    error?: string;
  }> {
    const { value, aiType } = await this.runWithFallback<string>({
      runChrome: async () => {
        const res = await this.chromeAI.generateSessionSummary(tabs);
        return { success: res.success, value: res.summary, error: res.error };
      },
      runLocal: async () => {
        const res = await this.localAI.generateSessionSummary(tabs);
        return { success: res.success, value: res.summary, error: res.error };
      },
      runFallback: async () => {
        const res = await this.fallbackAI.generateSessionSummary(tabs);
        return { success: res.success, value: res.summary, error: res.error };
      },
      isValid: (v): v is string => typeof v === 'string' && v.trim().length > 0,
      emergencyValue: () => `${tabs.length} tabs saved`,
    });

    return { success: true, summary: value, aiType };
  }

  /**
   * Generate session tags using configured provider with automatic fallback
   */
  async generateSessionTags(tabs: SessionTab[]): Promise<{
    success: boolean;
    tags?: string[];
    aiType?: AIProviderType;
    error?: string;
  }> {
    const { value, aiType } = await this.runWithFallback<string[]>({
      runChrome: async () => {
        const res = await this.chromeAI.generateSessionTags(tabs);
        return { success: res.success, value: res.tags, error: res.error };
      },
      runLocal: async () => {
        const res = await this.localAI.generateSessionTags(tabs);
        return { success: res.success, value: res.tags, error: res.error };
      },
      runFallback: async () => {
        const res = await this.fallbackAI.generateSessionTags(tabs);
        return { success: res.success, value: res.tags, error: res.error };
      },
      isValid: (v): v is string[] => Array.isArray(v) && v.length > 0,
      emergencyValue: () => ['browsing'],
    });

    return { success: true, tags: value, aiType };
  }

  /**
   * Generate name, summary, and tags in a single call with per-field fallback.
   */
  async enrichSession(tabs: SessionTab[]): Promise<SessionEnrichmentResult> {
    await this.initialize();

    const [nameRes, summaryRes, tagsRes] = await Promise.all([
      this.generateSessionName(tabs),
      this.generateSessionSummary(tabs),
      this.generateSessionTags(tabs),
    ]);

    const resolvedProvider: AIProviderType =
      nameRes.aiType && nameRes.aiType !== 'fallback'
        ? nameRes.aiType
        : summaryRes.aiType && summaryRes.aiType !== 'fallback'
          ? summaryRes.aiType
          : tagsRes.aiType || 'fallback';

    return {
      name: nameRes.name || this.generateEmergencyName(tabs),
      summary: summaryRes.summary || `${tabs.length} tabs saved`,
      tags: tagsRes.tags && tagsRes.tags.length > 0 ? tagsRes.tags : ['browsing'],
      aiType: resolvedProvider,
    };
  }

  /**
   * Get accurate AI service status without falsely claiming readiness before initialization.
   */
  getAIStatus(): {
    type: AIProviderType;
    initialized: boolean;
    chromeAvailable: boolean;
    chromeStatus: string;
  } {
    if (!this.isInitialized) {
      return {
        type: 'fallback',
        initialized: false,
        chromeAvailable: false,
        chromeStatus: 'Not initialized',
      };
    }

    const chromeAvailable = this.activeProvider === 'chrome';
    const chromeStatus =
      this.activeProvider === 'chrome'
        ? 'Available and ready'
        : this.activeProvider === 'local'
          ? 'Using local OpenAI-compatible endpoint'
          : 'Not available';

    return {
      type: this.activeProvider,
      initialized: true,
      chromeAvailable,
      chromeStatus,
    };
  }

  /**
   * Reset AI service (useful for re-initialization after settings changes)
   */
  reset(): void {
    this.isInitialized = false;
    this.activeProvider = 'fallback';
    this.configuredProvider = null;
    this.initializationPromise = null;

    if (this.chromeAI) {
      this.chromeAI.destroy();
    }
  }

  // Private helper methods

  private generateEmergencyName(tabs: SessionTab[]): string {
    const relevantTabs = tabs.filter(
      (tab) => !tab.url.startsWith('chrome://') && !tab.url.startsWith('chrome-extension://')
    );

    if (relevantTabs.length === 0) {
      return 'System Session';
    }

    const domains = relevantTabs
      .map((tab) => {
        try {
          return new URL(tab.url).hostname.replace(/^www\./, '').split('.')[0];
        } catch {
          return 'unknown';
        }
      })
      .filter((domain) => domain !== 'unknown');

    if (domains.length > 0) {
      const mostCommonDomain = this.getMostCommonString(domains);
      return `${mostCommonDomain.charAt(0).toUpperCase() + mostCommonDomain.slice(1)} Session`;
    }

    return `${relevantTabs.length} Tabs`;
  }

  private getMostCommonString(strings: string[]): string {
    const counts = strings.reduce(
      (acc, str) => {
        acc[str] = (acc[str] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    return Object.entries(counts).sort(([, a], [, b]) => b - a)[0]?.[0] || 'unknown';
  }
}
