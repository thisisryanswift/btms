import type { SessionTab } from '../../types/session';

export interface PromptTabInfo {
  title: string;
  url: string;
}

/** Leave out browser and extension pages, which say nothing about the Session */
export function filterRelevantTabs(tabs: SessionTab[]): SessionTab[] {
  return tabs.filter(
    (tab) => !tab.url.startsWith('chrome://') && !tab.url.startsWith('chrome-extension://')
  );
}

export function getMostCommon(values: string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] || 'unknown';
}

export function extractRelevantTabInfo(tabs: SessionTab[], maxTabs: number): PromptTabInfo[] {
  return filterRelevantTabs(tabs)
    .slice(0, maxTabs)
    .map((tab) => ({
      title: tab.title,
      url: extractDomain(tab.url),
    }));
}

export function extractDomain(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function buildSessionNamePrompt(tabInfo: PromptTabInfo[]): string {
  const tabsText = tabInfo.map((tab, i) => `${i + 1}. ${tab.title} (${tab.url})`).join('\n');

  return `Based on these browser tabs, suggest a concise, descriptive session name (max 60 characters):

${tabsText}

Requirements:
- Maximum 60 characters
- Focus on the main theme or purpose
- Be specific but not too detailed
- Examples: "React Development Setup", "Research - Web3", "Shopping - Electronics"

Respond with only the session name, nothing else.`;
}

export function buildSessionSummaryPrompt(tabInfo: PromptTabInfo[]): string {
  const tabsText = tabInfo.map((tab, i) => `${i + 1}. ${tab.title} (${tab.url})`).join('\n');

  return `Based on these browser tabs, provide a very brief one-line summary (max 100 characters):

${tabsText}

Requirements:
- Maximum 100 characters
- Capture the main activity or theme
- Be descriptive but concise
- Examples: "Setting up React development environment", "Comparing Web3 platforms"

Respond with only the summary, nothing else.`;
}

export function buildSessionTagsPrompt(tabInfo: PromptTabInfo[]): string {
  const tabsText = tabInfo.map((tab, i) => `${i + 1}. ${tab.title} (${tab.url})`).join('\n');

  return `Based on these browser tabs, suggest 3-5 relevant tags (lowercase, single words):

${tabsText}

Requirements:
- 3-5 tags maximum
- Single words, lowercase
- Focus on technology, activity, or topic
- Examples: development, shopping, research, tutorial, comparison

Respond with tags separated by commas (e.g., development, react, tutorial)`;
}

function stripMarkdownAndQuotes(value: string): string {
  return value
    .trim()
    .replace(/^#+\s+/, '')
    .replace(/^[-*•]\s+/, '')
    .replace(/^\d+\.\s+/, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/_(.*?)_/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .trim();
}

const PREAMBLE_PATTERN =
  /^(?:here(?:'s| is)\s+(?:a\s+|the\s+)?(?:concise\s+|suggested\s+|brief\s+)?(?:session\s+)?(?:name|title|summary|tags?)\s*:|sure[,!]?\s*(?:here(?:'s| is)\s+[^:]*:)?|(?:suggested\s+)?(?:session\s+)?(?:name|title|summary|tags?)\s*:)\s*/i;

function cleanSingleLineResponse(response: string, maxLength: number): string {
  const lines = response
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('```'));

  for (const rawLine of lines) {
    let cleaned = rawLine.replace(PREAMBLE_PATTERN, '').trim();
    cleaned = stripMarkdownAndQuotes(cleaned);
    // Run preamble strip once more in case markdown wrapped the label (e.g. **Session Name:** Foo)
    cleaned = cleaned.replace(PREAMBLE_PATTERN, '').trim();
    cleaned = stripMarkdownAndQuotes(cleaned);

    if (cleaned.length > 0) {
      return cleaned.length > maxLength ? cleaned.substring(0, maxLength).trim() : cleaned;
    }
  }

  return '';
}

export function cleanSessionName(response: string): string {
  return cleanSingleLineResponse(response, 60);
}

export function cleanSessionSummary(response: string): string {
  return cleanSingleLineResponse(response, 100);
}

export function cleanSessionTags(response: string): string[] {
  const withoutCodeFences = response.replace(/```[a-z]*\n?|```/gi, '').trim();
  const withoutPreamble = withoutCodeFences.replace(PREAMBLE_PATTERN, '').trim();

  const seen = new Set<string>();
  const tags: string[] = [];

  const parts = withoutPreamble.split(/[,\n]+/);
  for (const part of parts) {
    const cleaned = stripMarkdownAndQuotes(part)
      .replace(/^#/, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-');

    if (cleaned.length > 0 && cleaned.length <= 20 && !seen.has(cleaned)) {
      seen.add(cleaned);
      tags.push(cleaned);
      if (tags.length >= 5) {
        break;
      }
    }
  }

  return tags;
}
