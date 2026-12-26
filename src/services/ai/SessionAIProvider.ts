import type { SessionTab } from '../../types/session';
import {
  buildSessionNamePrompt,
  buildSessionSummaryPrompt,
  buildSessionTagsPrompt,
  cleanSessionName,
  cleanSessionSummary,
  cleanSessionTags,
  extractRelevantTabInfo,
  type PromptTabInfo,
} from './prompts';

/** What AI Enrichment generates for a Session */
export interface EnrichmentFields {
  name: string;
  summary: string;
  tags: string[];
}

export type EnrichmentField = keyof EnrichmentFields;

export type AIResult<F extends EnrichmentField> = {
  success: boolean;
  error?: string;
} & Partial<Pick<EnrichmentFields, F>>;

export function succeed<F extends EnrichmentField>(
  field: F,
  value: EnrichmentFields[F]
): AIResult<F> {
  return { success: true, [field]: value } as unknown as AIResult<F>;
}

/** Implemented by every AI provider, including the rule-based fallback */
export interface SessionAIProvider {
  generateSessionName(tabs: SessionTab[]): Promise<AIResult<'name'>>;
  generateSessionSummary(tabs: SessionTab[]): Promise<AIResult<'summary'>>;
  generateSessionTags(tabs: SessionTab[]): Promise<AIResult<'tags'>>;
}

interface PromptTask<V> {
  maxTabs: number;
  buildPrompt: (tabInfo: PromptTabInfo[]) => string;
  /** Returns an empty value if the response has nothing usable */
  clean: (response: string) => V;
}

const PROMPT_TASKS: { [F in EnrichmentField]: PromptTask<EnrichmentFields[F]> } = {
  name: { maxTabs: 10, buildPrompt: buildSessionNamePrompt, clean: cleanSessionName },
  summary: { maxTabs: 20, buildPrompt: buildSessionSummaryPrompt, clean: cleanSessionSummary },
  tags: { maxTabs: 10, buildPrompt: buildSessionTagsPrompt, clean: cleanSessionTags },
};

/** Provider that answers prompts with a language model. Never rejects. */
export abstract class PromptAIProvider implements SessionAIProvider {
  protected abstract runPrompt(prompt: string): Promise<string>;

  generateSessionName(tabs: SessionTab[]): Promise<AIResult<'name'>> {
    return this.generate('name', tabs);
  }

  generateSessionSummary(tabs: SessionTab[]): Promise<AIResult<'summary'>> {
    return this.generate('summary', tabs);
  }

  generateSessionTags(tabs: SessionTab[]): Promise<AIResult<'tags'>> {
    return this.generate('tags', tabs);
  }

  protected async generate<F extends EnrichmentField>(
    field: F,
    tabs: SessionTab[]
  ): Promise<AIResult<F>> {
    const task: PromptTask<EnrichmentFields[F]> = PROMPT_TASKS[field];
    const tabInfo = extractRelevantTabInfo(tabs, task.maxTabs);
    if (tabInfo.length === 0) {
      return { success: false, error: 'No relevant tabs to analyze' } as AIResult<F>;
    }

    try {
      const value = task.clean(await this.runPrompt(task.buildPrompt(tabInfo)));
      if (value.length === 0) {
        throw new Error(`Empty or invalid AI response for session ${field}`);
      }
      return succeed(field, value);
    } catch (error) {
      console.error(`❌ Failed to generate session ${field}:`, error);
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      } as AIResult<F>;
    }
  }
}
