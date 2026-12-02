import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AIService } from '../services/ai/AIService';
import { DEFAULT_SETTINGS, type BTMSSettings } from '../types/settings';
import type { SessionTab } from '../types/session';

const { mockChromeAI, mockLocalAI, mockFallbackAI, mockSettingsService } = vi.hoisted(() => ({
  mockChromeAI: {
    checkAvailability: vi.fn(),
    initialize: vi.fn(),
    generateSessionName: vi.fn(),
    generateSessionSummary: vi.fn(),
    generateSessionTags: vi.fn(),
    destroy: vi.fn(),
  },
  mockLocalAI: {
    checkAvailability: vi.fn(),
    generateSessionName: vi.fn(),
    generateSessionSummary: vi.fn(),
    generateSessionTags: vi.fn(),
    testConnection: vi.fn(),
  },
  mockFallbackAI: {
    generateSessionName: vi.fn(),
    generateSessionSummary: vi.fn(),
    generateSessionTags: vi.fn(),
  },
  mockSettingsService: {
    getSettings: vi.fn(),
  },
}));

vi.mock('../services/ai/ChromeAIService', () => ({
  ChromeAIService: {
    getInstance: () => mockChromeAI,
  },
}));

vi.mock('../services/ai/OpenAICompatibleAIService', () => ({
  OpenAICompatibleAIService: {
    getInstance: () => mockLocalAI,
  },
}));

vi.mock('../services/ai/FallbackAIService', () => ({
  FallbackAIService: {
    getInstance: () => mockFallbackAI,
  },
}));

vi.mock('../services/SettingsService', () => ({
  SettingsService: {
    getInstance: () => mockSettingsService,
  },
}));

function settingsWithProvider(provider: BTMSSettings['ai']['provider']): BTMSSettings {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.ai.provider = provider;
  settings.ai.localEndpoint = {
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.2',
    apiKey: '',
  };
  return settings;
}

function createMockTabs(): SessionTab[] {
  return [
    {
      id: 1,
      index: 0,
      url: 'https://amazon.com',
      title: 'Amazon - Online Shopping',
      pinned: false,
      active: true,
    },
    {
      id: 2,
      index: 1,
      url: 'https://bestbuy.com',
      title: 'Best Buy - Electronics',
      pinned: false,
      active: false,
    },
    {
      id: 3,
      index: 2,
      url: 'https://gap.com',
      title: 'Gap - Clothing Store',
      pinned: false,
      active: false,
    },
  ];
}

describe('AIService', () => {
  let aiService: AIService;

  beforeEach(() => {
    vi.clearAllMocks();
    AIService['instance'] = undefined as unknown as AIService;
    mockSettingsService.getSettings.mockResolvedValue(settingsWithProvider('chrome'));
    aiService = AIService.getInstance();
  });

  describe('getInstance', () => {
    it('returns singleton instance', () => {
      expect(AIService.getInstance()).toBe(aiService);
    });
  });

  describe('getAIStatus', () => {
    it('does not falsely claim Chrome AI is ready before initialization', () => {
      const status = aiService.getAIStatus();

      expect(status.initialized).toBe(false);
      expect(status.chromeAvailable).toBe(false);
      expect(status.chromeStatus).toBe('Not initialized');
    });

    it('reports accurate status after initializing with Chrome AI', async () => {
      mockChromeAI.checkAvailability.mockResolvedValue({ available: true });
      mockChromeAI.initialize.mockResolvedValue({ success: true });

      await aiService.initialize();
      const status = aiService.getAIStatus();

      expect(status.initialized).toBe(true);
      expect(status.type).toBe('chrome');
      expect(status.chromeAvailable).toBe(true);
    });
  });

  describe('provider selection from settings.ai.provider', () => {
    it('initializes with Chrome AI when provider is chrome and available', async () => {
      mockChromeAI.checkAvailability.mockResolvedValue({ available: true });
      mockChromeAI.initialize.mockResolvedValue({ success: true });

      const result = await aiService.initialize();

      expect(result.success).toBe(true);
      expect(result.aiType).toBe('chrome');
      expect(mockChromeAI.checkAvailability).toHaveBeenCalled();
      expect(mockChromeAI.initialize).toHaveBeenCalled();
      expect(mockLocalAI.checkAvailability).not.toHaveBeenCalled();
    });

    it('uses OpenAICompatibleAIService when provider is local and available', async () => {
      mockSettingsService.getSettings.mockResolvedValue(settingsWithProvider('local'));
      mockLocalAI.checkAvailability.mockResolvedValue({ available: true, status: 'available' });
      mockLocalAI.generateSessionName.mockResolvedValue({
        success: true,
        name: 'Local LLM Shopping',
      });

      const tabs = createMockTabs();
      const initResult = await aiService.initialize();
      const nameResult = await aiService.generateSessionName(tabs);

      expect(initResult.aiType).toBe('local');
      expect(nameResult).toEqual({
        success: true,
        name: 'Local LLM Shopping',
        aiType: 'local',
      });
      expect(mockChromeAI.checkAvailability).not.toHaveBeenCalled();
    });

    it('falls back to FallbackAIService when local provider is unavailable or errors', async () => {
      mockSettingsService.getSettings.mockResolvedValue(settingsWithProvider('local'));
      mockLocalAI.checkAvailability.mockResolvedValue({
        available: true,
        status: 'available',
      });
      mockLocalAI.generateSessionName.mockResolvedValue({
        success: false,
        error: 'Connection refused',
      });
      mockFallbackAI.generateSessionName.mockResolvedValue({
        success: true,
        name: 'Shopping - amazon',
      });

      const result = await aiService.generateSessionName(createMockTabs());

      expect(result).toEqual({
        success: true,
        name: 'Shopping - amazon',
        aiType: 'fallback',
      });
    });

    it('uses FallbackAIService directly when provider is fallback without calling Chrome or Local AI', async () => {
      mockSettingsService.getSettings.mockResolvedValue(settingsWithProvider('fallback'));
      mockFallbackAI.generateSessionName.mockResolvedValue({
        success: true,
        name: 'Shopping - amazon',
      });

      const initResult = await aiService.initialize();
      const nameResult = await aiService.generateSessionName(createMockTabs());

      expect(initResult.aiType).toBe('fallback');
      expect(nameResult).toEqual({
        success: true,
        name: 'Shopping - amazon',
        aiType: 'fallback',
      });
      expect(mockChromeAI.checkAvailability).not.toHaveBeenCalled();
      expect(mockLocalAI.checkAvailability).not.toHaveBeenCalled();
    });

    it('re-resolves provider when settings.ai.provider changes at runtime', async () => {
      mockSettingsService.getSettings.mockResolvedValue(settingsWithProvider('fallback'));
      mockFallbackAI.generateSessionName.mockResolvedValue({
        success: true,
        name: 'Fallback Name',
      });

      const first = await aiService.generateSessionName(createMockTabs());
      expect(first.aiType).toBe('fallback');

      // User switches to local in Settings
      mockSettingsService.getSettings.mockResolvedValue(settingsWithProvider('local'));
      mockLocalAI.checkAvailability.mockResolvedValue({ available: true, status: 'available' });
      mockLocalAI.generateSessionName.mockResolvedValue({
        success: true,
        name: 'Local Name',
      });

      const second = await aiService.generateSessionName(createMockTabs());
      expect(second).toEqual({
        success: true,
        name: 'Local Name',
        aiType: 'local',
      });
    });
  });

  describe('fallback & emergency recovery', () => {
    it('falls back to rule-based AI when Chrome AI is unavailable', async () => {
      mockChromeAI.checkAvailability.mockResolvedValue({
        available: false,
        reason: 'Not available',
      });

      const result = await aiService.initialize();
      expect(result.success).toBe(true);
      expect(result.aiType).toBe('fallback');
    });

    it('uses emergency fallback when both primary and fallback providers throw', async () => {
      mockChromeAI.checkAvailability.mockResolvedValue({ available: true });
      mockChromeAI.initialize.mockResolvedValue({ success: true });
      mockChromeAI.generateSessionName.mockRejectedValue(new Error('Chrome AI failed'));
      mockFallbackAI.generateSessionName.mockRejectedValue(new Error('Fallback failed'));

      const result = await aiService.generateSessionName(createMockTabs());

      expect(result.success).toBe(true);
      expect(result.name).toBeDefined();
      expect(result.aiType).toBe('fallback');
    });
  });

  describe('enrichSession', () => {
    it('returns name, summary, and tags in a single call using the active provider', async () => {
      mockChromeAI.checkAvailability.mockResolvedValue({ available: true });
      mockChromeAI.initialize.mockResolvedValue({ success: true });
      mockChromeAI.generateSessionName.mockResolvedValue({
        success: true,
        name: 'Shopping Comparison',
      });
      mockChromeAI.generateSessionSummary.mockResolvedValue({
        success: true,
        summary: 'Comparing electronics and clothing stores',
      });
      mockChromeAI.generateSessionTags.mockResolvedValue({
        success: true,
        tags: ['shopping', 'electronics'],
      });

      const enriched = await aiService.enrichSession(createMockTabs());

      expect(enriched).toEqual({
        name: 'Shopping Comparison',
        summary: 'Comparing electronics and clothing stores',
        tags: ['shopping', 'electronics'],
        aiType: 'chrome',
      });
    });

    it('gracefully falls back per-field when one generation call fails', async () => {
      mockSettingsService.getSettings.mockResolvedValue(settingsWithProvider('local'));
      mockLocalAI.checkAvailability.mockResolvedValue({ available: true, status: 'available' });
      mockLocalAI.generateSessionName.mockResolvedValue({
        success: true,
        name: 'Local Name',
      });
      mockLocalAI.generateSessionSummary.mockResolvedValue({
        success: false,
        error: 'Timeout',
      });
      mockLocalAI.generateSessionTags.mockResolvedValue({
        success: true,
        tags: ['shopping'],
      });
      mockFallbackAI.generateSessionSummary.mockResolvedValue({
        success: true,
        summary: '3 tabs across 3 sites',
      });

      const enriched = await aiService.enrichSession(createMockTabs());

      expect(enriched.name).toBe('Local Name');
      expect(enriched.summary).toBe('3 tabs across 3 sites');
      expect(enriched.tags).toEqual(['shopping']);
      expect(enriched.aiType).toBe('local');
    });
  });
});
