import type { SessionTab } from '../../types/session';
import { filterRelevantTabs, getMostCommon } from './prompts';
import {
  succeed,
  type AIResult,
  type EnrichmentField,
  type EnrichmentFields,
  type SessionAIProvider,
} from './SessionAIProvider';

const MULTI_PART_TLDS = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.jp',
  'ne.jp',
  'or.jp',
  'co.nz',
  'com.br',
  'com.mx',
  'co.in',
  'co.kr',
  'com.sg',
  'com.hk',
  'com.tw',
  'co.za',
]);

const SEARCH_DOMAINS = ['google.com', 'bing.com', 'duckduckgo.com', 'yahoo.com'];

const DEV_KEYWORDS = [
  'github',
  'stackoverflow',
  'npm',
  'react',
  'vue',
  'angular',
  'javascript',
  'typescript',
  'python',
  'node',
  'express',
  'docker',
  'kubernetes',
  'aws',
  'azure',
  'cloud',
];

const SOCIAL_KEYWORDS = [
  'twitter',
  'facebook',
  'instagram',
  'linkedin',
  'reddit',
  'youtube',
  'discord',
  'slack',
  'teams',
  'gmail',
];

const SHOPPING_KEYWORDS = [
  'amazon',
  'ebay',
  'walmart',
  'target',
  'etsy',
  'shopify',
  'booking',
  'expedia',
  'airbnb',
];

const RESEARCH_KEYWORDS = [
  'wikipedia',
  'medium',
  'hackernoon',
  'dev.to',
  'coursera',
  'udemy',
  'edx',
  'mit',
  'stanford',
];

const DOC_KEYWORDS = ['docs', 'documentation', 'api', 'reference', 'guide'];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileKeywordPatterns(keywords: string[]): RegExp[] {
  return keywords.map(
    (keyword) => new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(keyword)}(?:$|[^a-z0-9])`, 'i')
  );
}

const DEV_PATTERNS = compileKeywordPatterns(DEV_KEYWORDS);
const SOCIAL_PATTERNS = compileKeywordPatterns(SOCIAL_KEYWORDS);
const SHOPPING_PATTERNS = compileKeywordPatterns(SHOPPING_KEYWORDS);
const RESEARCH_PATTERNS = compileKeywordPatterns(RESEARCH_KEYWORDS);
const DOC_PATTERNS = compileKeywordPatterns(DOC_KEYWORDS);

/**
 * Fallback AI service for when Chrome Built-in AI or a local endpoint is unavailable.
 * Uses deterministic rule-based heuristics for naming, summarization, and tagging.
 */
export class FallbackAIService implements SessionAIProvider {
  private static instance: FallbackAIService;

  private constructor() {}

  static getInstance(): FallbackAIService {
    if (!FallbackAIService.instance) {
      FallbackAIService.instance = new FallbackAIService();
    }
    return FallbackAIService.instance;
  }

  /**
   * Generate session name using domain and content analysis
   */
  async generateSessionName(tabs: SessionTab[]): Promise<AIResult<'name'>> {
    return this.analyze('name', tabs, 'System Session', (relevantTabs) =>
      this.generateNameFromAnalysis(
        this.extractDomains(relevantTabs),
        this.identifyTopics(relevantTabs),
        this.identifyPatterns(relevantTabs)
      )
    );
  }

  /**
   * Generate session summary using simple rules
   */
  async generateSessionSummary(tabs: SessionTab[]): Promise<AIResult<'summary'>> {
    return this.analyze('summary', tabs, 'System and extension tabs', (relevantTabs) =>
      this.generateSummaryFromAnalysis(this.extractDomains(relevantTabs), relevantTabs.length)
    );
  }

  /**
   * Generate deterministic tags using word-boundary keyword extraction and domain analysis
   */
  async generateSessionTags(tabs: SessionTab[]): Promise<AIResult<'tags'>> {
    return this.analyze('tags', tabs, ['system'], (relevantTabs) =>
      this.generateTagsFromAnalysis(relevantTabs)
    );
  }

  /**
   * Check availability (always available for fallback)
   */
  async checkAvailability(): Promise<{
    available: boolean;
    status: string;
    reason: string;
  }> {
    return {
      available: true,
      status: 'available',
      reason: 'Rule-based fallback service always available',
    };
  }

  // Private helper methods

  private analyze<F extends EnrichmentField>(
    field: F,
    tabs: SessionTab[],
    valueWithoutTabs: EnrichmentFields[F],
    getValue: (relevantTabs: SessionTab[]) => EnrichmentFields[F]
  ): AIResult<F> {
    try {
      const relevantTabs = filterRelevantTabs(tabs);
      return succeed(field, relevantTabs.length > 0 ? getValue(relevantTabs) : valueWithoutTabs);
    } catch (error) {
      console.error(`❌ Failed to generate fallback session ${field}:`, error);
      return {
        success: false,
        error: `Fallback ${field} generation failed: ${error}`,
      } as AIResult<F>;
    }
  }

  private extractDomains(tabs: SessionTab[]): string[] {
    return tabs.map((tab) => {
      try {
        return new URL(tab.url).hostname.toLowerCase();
      } catch {
        return 'unknown';
      }
    });
  }

  /**
   * Extract the primary site label from a hostname.
   * Examples:
   * - docs.github.com -> github
   * - www.google.com -> google
   * - news.bbc.co.uk -> bbc
   * - localhost -> localhost
   */
  private extractBaseDomain(hostname: string): string {
    const cleaned = hostname.toLowerCase().replace(/^www\./, '');
    if (!cleaned || cleaned === 'unknown') {
      return 'unknown';
    }

    // Return IP addresses or single-label hostnames (e.g. localhost) as-is
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(cleaned) || !cleaned.includes('.')) {
      return cleaned;
    }

    const parts = cleaned.split('.').filter(Boolean);
    if (parts.length < 2) {
      return parts[0] || 'unknown';
    }

    const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (parts.length >= 3 && MULTI_PART_TLDS.has(lastTwo)) {
      return parts[parts.length - 3];
    }

    return parts[parts.length - 2];
  }

  private isSearchDomain(hostname: string): boolean {
    const normalized = hostname.toLowerCase().replace(/^www\./, '');
    return SEARCH_DOMAINS.some(
      (searchDomain) => normalized === searchDomain || normalized.endsWith(`.${searchDomain}`)
    );
  }

  private matchesAnyPattern(text: string, patterns: RegExp[]): boolean {
    return patterns.some((pattern) => pattern.test(text));
  }

  private identifyTopics(tabs: SessionTab[]): string[] {
    const topics: string[] = [];
    const allText = tabs.map((tab) => `${tab.title} ${tab.url}`).join(' ');

    if (this.matchesAnyPattern(allText, DEV_PATTERNS)) {
      topics.push('development');
    }

    if (this.matchesAnyPattern(allText, SOCIAL_PATTERNS)) {
      topics.push('social');
    }

    if (this.matchesAnyPattern(allText, SHOPPING_PATTERNS)) {
      topics.push('shopping');
    }

    if (this.matchesAnyPattern(allText, RESEARCH_PATTERNS)) {
      topics.push('research');
    }

    return topics;
  }

  private identifyPatterns(tabs: SessionTab[]): string[] {
    const patterns: string[] = [];

    const domains = this.extractDomains(tabs);
    const domainCounts = domains.reduce(
      (acc, domain) => {
        const base = this.extractBaseDomain(domain);
        acc[base] = (acc[base] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    const hasMultipleFromSameDomain = Object.values(domainCounts).some((count) => count > 2);
    if (hasMultipleFromSameDomain) {
      patterns.push('deep-dive');
    }

    const searchTabCount = domains.filter((domain) => this.isSearchDomain(domain)).length;
    if (searchTabCount > 2) {
      patterns.push('research');
    }

    const allText = tabs.map((tab) => `${tab.title} ${tab.url}`).join(' ');
    if (this.matchesAnyPattern(allText, DOC_PATTERNS)) {
      patterns.push('documentation');
    }

    return patterns;
  }

  private generateNameFromAnalysis(
    domains: string[],
    topics: string[],
    patterns: string[]
  ): string {
    const baseDomains = domains
      .map((domain) => this.extractBaseDomain(domain))
      .filter((base) => base !== 'unknown');

    const topBaseDomain = baseDomains.length > 0 ? getMostCommon(baseDomains) : undefined;

    const topic = topics[0];
    const pattern = patterns[0];

    if (topic && pattern) {
      return `${this.capitalize(topic)} - ${pattern}`;
    }

    if (topic && topBaseDomain) {
      return `${this.capitalize(topic)} - ${topBaseDomain}`;
    }

    if (topic) {
      return this.capitalize(topic);
    }

    if (topBaseDomain) {
      return this.capitalize(topBaseDomain);
    }

    return 'Browsing Session';
  }

  private generateSummaryFromAnalysis(domains: string[], tabCount: number): string {
    const uniqueDomains = [...new Set(domains)];
    const primaryDomain = getMostCommon(domains);

    if (uniqueDomains.length === 1) {
      return `${tabCount} tabs from ${primaryDomain}`;
    }

    if (uniqueDomains.length <= 3) {
      return `${tabCount} tabs across ${uniqueDomains.length} sites`;
    }

    return `Browsing session with ${tabCount} tabs`;
  }

  private generateTagsFromAnalysis(tabs: SessionTab[]): string[] {
    const tags: Set<string> = new Set();

    // Domain-based tags
    const domains = this.extractDomains(tabs);
    domains.forEach((domain) => {
      const baseDomain = this.extractBaseDomain(domain);
      if (baseDomain && baseDomain !== 'unknown' && baseDomain.length < 15) {
        tags.add(baseDomain);
      }
    });

    // Topic-based tags
    const topics = this.identifyTopics(tabs);
    topics.forEach((topic) => tags.add(topic));

    // Pattern-based tags
    const patterns = this.identifyPatterns(tabs);
    patterns.forEach((pattern) => tags.add(pattern));

    const tagArray = Array.from(tags).slice(0, 5);
    return tagArray.length > 0 ? tagArray : ['browsing'];
  }

  private capitalize(value: string): string {
    return value.charAt(0).toUpperCase() + value.slice(1);
  }
}
