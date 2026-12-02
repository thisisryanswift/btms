import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FallbackAIService } from '../services/ai/FallbackAIService';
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

describe('FallbackAIService', () => {
  let service: FallbackAIService;

  beforeEach(() => {
    service = FallbackAIService.getInstance();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('subdomain extraction', () => {
    it('extracts base domain from subdomains like docs.github.com -> github', async () => {
      const tabs = [
        makeTab('https://docs.github.com/en/actions', 'GitHub Actions Docs', 1),
        makeTab('https://docs.github.com/en/rest', 'GitHub REST Docs', 2),
      ];

      const tagsResult = await service.generateSessionTags(tabs);
      expect(tagsResult.success).toBe(true);
      expect(tagsResult.tags).toContain('github');
      expect(tagsResult.tags).not.toContain('docs');
    });

    it('extracts base domain from multi-level and country-code TLDs', async () => {
      const tabs = [
        makeTab('https://news.bbc.co.uk/world', 'World News', 1),
      ];

      const nameResult = await service.generateSessionName(tabs);
      const tagsResult = await service.generateSessionTags(tabs);

      expect(nameResult.success).toBe(true);
      expect(nameResult.name).toBe('Bbc');
      expect(tagsResult.success).toBe(true);
      expect(tagsResult.tags).toContain('bbc');
      expect(tagsResult.tags).not.toContain('news');
      expect(tagsResult.tags).not.toContain('co');
    });

    it('strips www. when deriving domain name', async () => {
      const tabs = [
        makeTab('https://www.example.com/page', 'Example Page', 1),
      ];

      const nameResult = await service.generateSessionName(tabs);
      expect(nameResult.success).toBe(true);
      expect(nameResult.name).toBe('Example');
    });
  });

  describe('search domain matching', () => {
    it('detects search-heavy sessions on www.google.com', async () => {
      const tabs = [
        makeTab('https://www.google.com/search?q=one', 'one - Google Search', 1),
        makeTab('https://www.google.com/search?q=two', 'two - Google Search', 2),
        makeTab('https://www.google.com/search?q=three', 'three - Google Search', 3),
      ];

      const tagsResult = await service.generateSessionTags(tabs);
      expect(tagsResult.success).toBe(true);
      expect(tagsResult.tags).toContain('research');
    });

    it('detects search-heavy sessions across mixed search engines with subdomains', async () => {
      const tabs = [
        makeTab('https://www.google.com/search?q=a', 'a', 1),
        makeTab('https://www.bing.com/search?q=b', 'b', 2),
        makeTab('https://search.yahoo.com/search?p=c', 'c', 3),
      ];

      const tagsResult = await service.generateSessionTags(tabs);
      expect(tagsResult.success).toBe(true);
      expect(tagsResult.tags).toContain('research');
    });
  });

  describe('word-boundary keyword matching', () => {
    it('does not match partial substrings like "mit" inside "commit" or "api" inside "rapid"', async () => {
      const tabs = [
        makeTab('https://example.com/commit-history', 'Review commit log and rapid submit', 1),
      ];

      const tagsResult = await service.generateSessionTags(tabs);
      expect(tagsResult.success).toBe(true);
      expect(tagsResult.tags).not.toContain('research');
      expect(tagsResult.tags).not.toContain('documentation');
    });

    it('matches whole-word keywords like "MIT" and "API"', async () => {
      const tabs = [
        makeTab('https://ocw.mit.edu/courses', 'MIT OpenCourseWare API Reference', 1),
      ];

      const tagsResult = await service.generateSessionTags(tabs);
      expect(tagsResult.success).toBe(true);
      expect(tagsResult.tags).toContain('research');
      expect(tagsResult.tags).toContain('documentation');
    });
  });

  describe('deterministic tags without time-of-day pollution', () => {
    it('never adds work, evening, or late-night tags regardless of system time', async () => {
      const tabs = [
        makeTab('https://example.com/article', 'Interesting Article', 1),
      ];

      const times = [
        new Date('2026-01-01T10:00:00'), // work hours
        new Date('2026-01-01T20:00:00'), // evening
        new Date('2026-01-01T02:00:00'), // late-night
      ];

      const results: string[][] = [];
      for (const time of times) {
        vi.useFakeTimers();
        vi.setSystemTime(time);
        const res = await service.generateSessionTags(tabs);
        expect(res.success).toBe(true);
        expect(res.tags).not.toContain('work');
        expect(res.tags).not.toContain('evening');
        expect(res.tags).not.toContain('late-night');
        results.push(res.tags ?? []);
      }

      expect(results[0]).toEqual(results[1]);
      expect(results[1]).toEqual(results[2]);
    });
  });

  describe('system tabs and summaries', () => {
    it('handles system-only tabs cleanly', async () => {
      const tabs = [
        makeTab('chrome://settings', 'Settings', 1),
        makeTab('chrome-extension://abc/options.html', 'Options', 2),
      ];

      const name = await service.generateSessionName(tabs);
      const summary = await service.generateSessionSummary(tabs);
      const tags = await service.generateSessionTags(tabs);

      expect(name).toEqual({ success: true, name: 'System Session' });
      expect(summary).toEqual({ success: true, summary: 'System and extension tabs' });
      expect(tags).toEqual({ success: true, tags: ['system'] });
    });

    it('generates concise summaries based on unique domain count', async () => {
      const singleSite = await service.generateSessionSummary([
        makeTab('https://github.com/a', 'A', 1),
        makeTab('https://github.com/b', 'B', 2),
      ]);
      expect(singleSite).toEqual({ success: true, summary: '2 tabs from github.com' });

      const multiSite = await service.generateSessionSummary([
        makeTab('https://github.com/a', 'A', 1),
        makeTab('https://npmjs.com/b', 'B', 2),
      ]);
      expect(multiSite).toEqual({ success: true, summary: '2 tabs across 2 sites' });

      const manySites = await service.generateSessionSummary([
        makeTab('https://a.com', 'A', 1),
        makeTab('https://b.com', 'B', 2),
        makeTab('https://c.com', 'C', 3),
        makeTab('https://d.com', 'D', 4),
      ]);
      expect(manySites).toEqual({ success: true, summary: 'Browsing session with 4 tabs' });
    });
  });
});
