import { ChromeAIService } from './ChromeAIService';
import { OpenAICompatibleAIService } from './OpenAICompatibleAIService';
import { FallbackAIService } from './FallbackAIService';
import { filterRelevantTabs, getMostCommon } from './prompts';
import type {
  AIResult,
  EnrichmentField,
  EnrichmentFields,
  SessionAIProvider,
} from './SessionAIProvider';
import { SettingsService } from '../SettingsService';
import type { SessionTab } from '../../types/session';
import type { BTMSSettings } from '../../types/settings';

export type AIProviderType = BTMSSettings['ai']['provider'];

export interface SessionEnrichmentResult extends EnrichmentFields {
  aiType: AIProviderType;
}

/** Always has a value: rules and a last resort cover for a failed provider */
type RoutedResult<F extends EnrichmentField> = Pick<EnrichmentFields, F> & {
  success: true;
  aiType: AIProviderType;
};

function hasContent(value: string | string[]): boolean {
  return (typeof value === 'string' ? value.trim() : value).length > 0;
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
    let isReady = false;
    try {
      isReady = await this.prepareProvider(desiredProvider);
    } catch (error) {
      console.error(`❌ Error preparing ${desiredProvider} AI:`, error);
    }
    this.activeProvider = isReady ? desiredProvider : 'fallback';
    this.isInitialized = true;
  }

  private async prepareProvider(provider: AIProviderType): Promise<boolean> {
    switch (provider) {
      case 'chrome':
        return (
          (await this.chromeAI.checkAvailability()).available &&
          (await this.chromeAI.initialize()).success
        );
      case 'local':
        return (await this.localAI.checkAvailability()).available;
      case 'fallback':
        return true;
    }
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
   * Ask the active provider, then the rule-based one, and use the first usable
   * answer. `emergencyValue` covers both of them failing.
   */
  private async generate<F extends EnrichmentField>(
    field: F,
    ask: (provider: SessionAIProvider) => Promise<AIResult<F>>,
    emergencyValue: () => EnrichmentFields[F]
  ): Promise<{ value: EnrichmentFields[F]; aiType: AIProviderType }> {
    await this.initialize();

    const providers = { chrome: this.chromeAI, local: this.localAI, fallback: this.fallbackAI };
    for (const aiType of new Set<AIProviderType>([this.activeProvider, 'fallback'])) {
      try {
        const result = await ask(providers[aiType]);
        const value = result[field] as EnrichmentFields[F] | undefined;
        if (result.success && value && hasContent(value)) {
          return { value, aiType };
        }
      } catch (error) {
        console.warn(`⚠️ ${aiType} AI call failed:`, error);
      }
    }

    return { value: emergencyValue(), aiType: 'fallback' };
  }

  /**
   * Generate session name using configured provider with automatic fallback
   */
  async generateSessionName(tabs: SessionTab[]): Promise<RoutedResult<'name'>> {
    const { value, aiType } = await this.generate(
      'name',
      (provider) => provider.generateSessionName(tabs),
      () => this.generateEmergencyName(tabs)
    );
    return { success: true, name: value, aiType };
  }

  /**
   * Generate session summary using configured provider with automatic fallback
   */
  async generateSessionSummary(tabs: SessionTab[]): Promise<RoutedResult<'summary'>> {
    const { value, aiType } = await this.generate(
      'summary',
      (provider) => provider.generateSessionSummary(tabs),
      () => `${tabs.length} tabs saved`
    );
    return { success: true, summary: value, aiType };
  }

  /**
   * Generate session tags using configured provider with automatic fallback
   */
  async generateSessionTags(tabs: SessionTab[]): Promise<RoutedResult<'tags'>> {
    const { value, aiType } = await this.generate(
      'tags',
      (provider) => provider.generateSessionTags(tabs),
      () => ['browsing']
    );
    return { success: true, tags: value, aiType };
  }

  /**
   * Generate name, summary, and tags in a single call with per-field fallback.
   */
  async enrichSession(tabs: SessionTab[]): Promise<SessionEnrichmentResult> {
    await this.initialize();

    const [nameResult, summaryResult, tagsResult] = await Promise.all([
      this.generateSessionName(tabs),
      this.generateSessionSummary(tabs),
      this.generateSessionTags(tabs),
    ]);

    return {
      name: nameResult.name,
      summary: summaryResult.summary,
      tags: tagsResult.tags,
      aiType:
        [nameResult, summaryResult, tagsResult].find((result) => result.aiType !== 'fallback')
          ?.aiType ?? 'fallback',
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
    const relevantTabs = filterRelevantTabs(tabs);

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
      const mostCommonDomain = getMostCommon(domains);
      return `${mostCommonDomain.charAt(0).toUpperCase() + mostCommonDomain.slice(1)} Session`;
    }

    return `${relevantTabs.length} Tabs`;
  }
}
