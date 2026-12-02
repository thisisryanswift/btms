import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  OpenAICompatibleAIService,
  normalizeChatCompletionsUrl,
  getOriginPattern,
} from '../services/ai/OpenAICompatibleAIService';
import { SettingsService } from '../services/SettingsService';
import { DEFAULT_SETTINGS, type BTMSSettings } from '../types/settings';
import type { SessionTab } from '../types/session';

function makeTab(url: string, title: string, id = 1): SessionTab {
  return {
    id,
    index: id - 1,
    url,
    title,
    pinned: false,
    active: id === 1,
  };
}

function makeSettings(
  endpointOverrides: Partial<BTMSSettings['ai']['localEndpoint']> = {}
): BTMSSettings {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.ai.provider = 'local';
  settings.ai.localEndpoint = {
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.2',
    apiKey: '',
    ...endpointOverrides,
  };
  return settings;
}

describe('OpenAICompatibleAIService', () => {
  let service: OpenAICompatibleAIService;
  let fetchMock: ReturnType<typeof vi.fn>;
  let permissionsContainsMock: ReturnType<typeof vi.fn>;
  let permissionsRequestMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    OpenAICompatibleAIService['instance'] = undefined as unknown as OpenAICompatibleAIService;
    service = OpenAICompatibleAIService.getInstance();

    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    permissionsContainsMock = vi.fn().mockResolvedValue(true);
    permissionsRequestMock = vi.fn().mockResolvedValue(true);
    (globalThis.chrome as any).permissions = {
      contains: permissionsContainsMock,
      request: permissionsRequestMock,
    };

    vi.spyOn(SettingsService.getInstance(), 'getSettings').mockResolvedValue(makeSettings());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('URL normalization & origin pattern', () => {
    it('normalizes base URLs to {baseUrl}/v1/chat/completions without duplicating /v1', () => {
      expect(normalizeChatCompletionsUrl('http://localhost:11434')).toBe(
        'http://localhost:11434/v1/chat/completions'
      );
      expect(normalizeChatCompletionsUrl('http://localhost:11434/')).toBe(
        'http://localhost:11434/v1/chat/completions'
      );
      expect(normalizeChatCompletionsUrl('http://localhost:11434/v1')).toBe(
        'http://localhost:11434/v1/chat/completions'
      );
      expect(normalizeChatCompletionsUrl('http://localhost:11434/v1/')).toBe(
        'http://localhost:11434/v1/chat/completions'
      );
      expect(normalizeChatCompletionsUrl('http://localhost:11434/v1/chat/completions')).toBe(
        'http://localhost:11434/v1/chat/completions'
      );
      expect(normalizeChatCompletionsUrl('https://my-llm.internal/proxy/v1')).toBe(
        'https://my-llm.internal/proxy/v1/chat/completions'
      );
    });

    it('extracts valid chrome origin permission patterns and rejects non-http protocols', () => {
      expect(getOriginPattern('http://localhost:11434/v1')).toBe('http://localhost:11434/*');
      expect(getOriginPattern('https://api.example.com/v1')).toBe('https://api.example.com/*');
      expect(getOriginPattern('file:///etc/passwd')).toBeNull();
      expect(getOriginPattern('not-a-url')).toBeNull();
    });
  });

  describe('generation via /v1/chat/completions', () => {
    it('generates name, summary, and tags without Authorization header when apiKey is empty', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [{ message: { content: 'Session Name: "React Refactoring"' } }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [{ message: { content: 'Refactoring React hooks and state' } }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [{ message: { content: 'react, hooks, refactoring' } }],
          }),
        });

      const tabs = [makeTab('https://react.dev/reference/react', 'React Hooks')];

      const name = await service.generateSessionName(tabs);
      const summary = await service.generateSessionSummary(tabs);
      const tags = await service.generateSessionTags(tabs);

      expect(name).toEqual({ success: true, name: 'React Refactoring' });
      expect(summary).toEqual({ success: true, summary: 'Refactoring React hooks and state' });
      expect(tags).toEqual({ success: true, tags: ['react', 'hooks', 'refactoring'] });

      expect(fetchMock).toHaveBeenCalledTimes(3);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('http://localhost:11434/v1/chat/completions');
      expect(init.headers['Authorization']).toBeUndefined();
      expect(JSON.parse(init.body).model).toBe('llama3.2');
    });

    it('includes Authorization: Bearer header when apiKey is configured', async () => {
      vi.spyOn(SettingsService.getInstance(), 'getSettings').mockResolvedValue(
        makeSettings({ apiKey: 'sk-local-secret' })
      );

      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: 'Local LLM Session' } }],
        }),
      });

      const res = await service.generateSessionName([makeTab('https://example.com', 'Example')]);
      expect(res).toEqual({ success: true, name: 'Local LLM Session' });

      const [, init] = fetchMock.mock.calls[0];
      expect(init.headers['Authorization']).toBe('Bearer sk-local-secret');
    });

    it('checks chrome.permissions before calling fetch and fails cleanly when missing', async () => {
      permissionsContainsMock.mockResolvedValueOnce(false);

      const res = await service.generateSessionName([makeTab('https://example.com', 'Example')]);

      expect(res.success).toBe(false);
      expect(res.error).toMatch(/permission/i);
      expect(permissionsContainsMock).toHaveBeenCalledWith({
        origins: ['http://localhost:11434/*'],
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('handles HTTP errors, network errors, and empty choices cleanly', async () => {
      const tabs = [makeTab('https://example.com', 'Example')];

      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        text: async () => 'Model not found',
      });
      const httpErr = await service.generateSessionName(tabs);
      expect(httpErr.success).toBe(false);
      expect(httpErr.error).toContain('500');

      fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      const netErr = await service.generateSessionName(tabs);
      expect(netErr.success).toBe(false);
      expect(netErr.error).toMatch(/Failed to fetch/i);

      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ choices: [{ message: { content: '   ' } }] }),
      });
      const emptyErr = await service.generateSessionName(tabs);
      expect(emptyErr.success).toBe(false);
    });
  });

  describe('testConnection', () => {
    it('verifies endpoint connectivity and returns ok + latencyMs', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: 'pong' } }],
        }),
      });

      const result = await service.testConnection({
        baseUrl: 'http://127.0.0.1:1234',
        model: 'qwen2.5',
        apiKey: '',
      });

      expect(result.ok).toBe(true);
      expect(typeof result.latencyMs).toBe('number');
      expect(fetchMock).toHaveBeenCalledWith(
        'http://127.0.0.1:1234/v1/chat/completions',
        expect.objectContaining({ method: 'POST' })
      );
    });

    it('requests host permission when requestPermission is true and reports denial cleanly', async () => {
      permissionsContainsMock.mockResolvedValueOnce(false);
      permissionsRequestMock.mockResolvedValueOnce(false);

      const result = await service.testConnection(
        { baseUrl: 'http://localhost:11434/v1', model: 'llama3.2', apiKey: '' },
        { requestPermission: true }
      );

      expect(permissionsRequestMock).toHaveBeenCalledWith({
        origins: ['http://localhost:11434/*'],
      });
      expect(result.ok).toBe(false);
      expect(result.permissionDenied).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('fails fast if model is empty', async () => {
      const result = await service.testConnection({
        baseUrl: 'http://localhost:11434/v1',
        model: '   ',
        apiKey: '',
      });

      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/model/i);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
