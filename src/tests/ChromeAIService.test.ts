import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ChromeAIService } from '../services/ai/ChromeAIService';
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

function createMockSession(promptImpl?: (input: string) => Promise<string>) {
  const session = {
    inputUsage: 0,
    inputQuota: 4096,
    topK: 2,
    temperature: 0.3,
    onquotaoverflow: null,
    prompt: vi.fn(promptImpl ?? (async () => 'React Development')),
    promptStreaming: vi.fn(),
    destroy: vi.fn(),
    clone: vi.fn(),
  };
  return session;
}

describe('ChromeAIService', () => {
  let service: ChromeAIService;

  beforeEach(() => {
    vi.clearAllMocks();
    ChromeAIService['instance'] = undefined as unknown as ChromeAIService;
    service = ChromeAIService.getInstance();
  });

  describe('initialize concurrency guard', () => {
    it('deduplicates concurrent initialize() calls so LanguageModel.create runs once', async () => {
      const baseSession = createMockSession();
      let resolveCreate!: (value: typeof baseSession) => void;

      vi.mocked(LanguageModel.availability).mockResolvedValue('available');
      vi.mocked(LanguageModel.create).mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveCreate = resolve;
          })
      );

      const p1 = service.initialize();
      const p2 = service.initialize();

      // Wait a microtask for availability() to settle and create() to be called
      await Promise.resolve();
      await Promise.resolve();
      resolveCreate(baseSession);

      const [r1, r2] = await Promise.all([p1, p2]);

      expect(r1.success).toBe(true);
      expect(r2.success).toBe(true);
      expect(LanguageModel.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('stateless per-request session lifecycle', () => {
    it('clones the base session per request, never prompts the base session, and destroys each clone', async () => {
      const clone1 = createMockSession(async () => 'React Docs Session');
      const clone2 = createMockSession(async () => 'Reading React documentation');
      const baseSession = createMockSession();
      baseSession.clone
        .mockResolvedValueOnce(clone1)
        .mockResolvedValueOnce(clone2);

      vi.mocked(LanguageModel.availability).mockResolvedValue('available');
      vi.mocked(LanguageModel.create).mockResolvedValue(baseSession);

      const tabs = [makeTab('https://react.dev/learn', 'Learn React')];

      const nameRes = await service.generateSessionName(tabs);
      const summaryRes = await service.generateSessionSummary(tabs);

      expect(nameRes).toEqual({ success: true, name: 'React Docs Session' });
      expect(summaryRes).toEqual({ success: true, summary: 'Reading React documentation' });

      expect(baseSession.prompt).not.toHaveBeenCalled();
      expect(baseSession.clone).toHaveBeenCalledTimes(2);
      expect(clone1.prompt).toHaveBeenCalledTimes(1);
      expect(clone1.destroy).toHaveBeenCalledTimes(1);
      expect(clone2.prompt).toHaveBeenCalledTimes(1);
      expect(clone2.destroy).toHaveBeenCalledTimes(1);
    });

    it('destroys cloned session even when prompt() throws', async () => {
      const failingClone = createMockSession(async () => {
        throw new Error('Quota exceeded');
      });
      const baseSession = createMockSession();
      baseSession.clone.mockResolvedValueOnce(failingClone);

      vi.mocked(LanguageModel.availability).mockResolvedValue('available');
      vi.mocked(LanguageModel.create).mockResolvedValue(baseSession);

      const res = await service.generateSessionName([
        makeTab('https://react.dev/learn', 'Learn React'),
      ]);

      expect(res.success).toBe(false);
      expect(failingClone.destroy).toHaveBeenCalledTimes(1);
    });

    it('falls back to create/destroy per request when clone() is not supported', async () => {
      const baseSession = createMockSession();
      // Remove clone to simulate older runtime
      const baseWithoutClone = { ...baseSession, clone: undefined };
      const freshSession = createMockSession(async () => 'Fresh Session Name');

      vi.mocked(LanguageModel.availability).mockResolvedValue('available');
      vi.mocked(LanguageModel.create)
        .mockResolvedValueOnce(baseWithoutClone as any)
        .mockResolvedValueOnce(freshSession as any);

      const res = await service.generateSessionName([
        makeTab('https://vitejs.dev', 'Vite'),
      ]);

      expect(res).toEqual({ success: true, name: 'Fresh Session Name' });
      expect(baseWithoutClone.prompt).not.toHaveBeenCalled();
      expect(freshSession.prompt).toHaveBeenCalledTimes(1);
      expect(freshSession.destroy).toHaveBeenCalledTimes(1);
    });
  });

  describe('caching in generateSessionName', () => {
    it('caches generated session names for identical tab inputs', async () => {
      const clone1 = createMockSession(async () => 'TypeScript Docs');
      const baseSession = createMockSession();
      baseSession.clone.mockResolvedValue(clone1);

      vi.mocked(LanguageModel.availability).mockResolvedValue('available');
      vi.mocked(LanguageModel.create).mockResolvedValue(baseSession);

      const tabs = [makeTab('https://www.typescriptlang.org/docs', 'TS Docs')];

      const first = await service.generateSessionName(tabs);
      const second = await service.generateSessionName(tabs);

      expect(first).toEqual({ success: true, name: 'TypeScript Docs' });
      expect(second).toEqual({ success: true, name: 'TypeScript Docs' });
      expect(baseSession.clone).toHaveBeenCalledTimes(1);
      expect(clone1.prompt).toHaveBeenCalledTimes(1);
    });
  });

  describe('response cleaning & empty rejection', () => {
    it('strips markdown formatting and LLM preambles from name, summary, and tags', async () => {
      const nameClone = createMockSession(async () => 'Session Name: **"React Development"**\nExtra commentary');
      const summaryClone = createMockSession(async () => 'Summary: *Building a React app with Vite*');
      const tagsClone = createMockSession(async () => 'Tags: `react`, **TypeScript**, - vite, frontend');

      const baseSession = createMockSession();
      baseSession.clone
        .mockResolvedValueOnce(nameClone)
        .mockResolvedValueOnce(summaryClone)
        .mockResolvedValueOnce(tagsClone);

      vi.mocked(LanguageModel.availability).mockResolvedValue('available');
      vi.mocked(LanguageModel.create).mockResolvedValue(baseSession);

      const tabs = [makeTab('https://react.dev', 'React')];

      const name = await service.generateSessionName(tabs);
      const summary = await service.generateSessionSummary(tabs);
      const tags = await service.generateSessionTags(tabs);

      expect(name).toEqual({ success: true, name: 'React Development' });
      expect(summary).toEqual({ success: true, summary: 'Building a React app with Vite' });
      expect(tags).toEqual({ success: true, tags: ['react', 'typescript', 'vite', 'frontend'] });
    });

    it('rejects empty or whitespace-only responses and does not cache them', async () => {
      const emptyClone = createMockSession(async () => '   \n  ');
      const validClone = createMockSession(async () => 'Valid Name');
      const baseSession = createMockSession();
      baseSession.clone
        .mockResolvedValueOnce(emptyClone)
        .mockResolvedValueOnce(validClone);

      vi.mocked(LanguageModel.availability).mockResolvedValue('available');
      vi.mocked(LanguageModel.create).mockResolvedValue(baseSession);

      const tabs = [makeTab('https://example.com', 'Example')];

      const first = await service.generateSessionName(tabs);
      expect(first.success).toBe(false);

      const second = await service.generateSessionName(tabs);
      expect(second).toEqual({ success: true, name: 'Valid Name' });
      expect(baseSession.clone).toHaveBeenCalledTimes(2);
    });
  });

  describe('prompt timeout', () => {
    it('aborts a prompt that never settles and destroys its session', async () => {
      vi.useFakeTimers();
      try {
        const stuck = createMockSession();
        stuck.prompt.mockImplementation(((_input: string, options?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            options?.signal?.addEventListener('abort', () => reject(options.signal!.reason));
          })) as any);
        const baseSession = createMockSession();
        baseSession.clone.mockResolvedValue(stuck);
        vi.mocked(LanguageModel.availability).mockResolvedValue('available');
        vi.mocked(LanguageModel.create).mockResolvedValue(baseSession);

        const settled = vi.fn();
        void service.generateSessionName([makeTab('https://a.com/', 'A')]).then(settled);
        await vi.advanceTimersByTimeAsync(60_000);

        expect(settled).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
        expect(stuck.destroy).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
