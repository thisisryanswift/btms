import type { SessionTab } from '../../types/session';
import type { BTMSSettings } from '../../types/settings';
import { SettingsService } from '../SettingsService';
import {
  buildSessionNamePrompt,
  buildSessionSummaryPrompt,
  buildSessionTagsPrompt,
  cleanSessionName,
  cleanSessionSummary,
  cleanSessionTags,
  extractRelevantTabInfo,
} from './prompts';

export type LocalEndpointConfig = BTMSSettings['ai']['localEndpoint'];

export interface TestConnectionOptions {
  requestPermission?: boolean;
  timeoutMs?: number;
}

export interface TestConnectionResult {
  ok: boolean;
  latencyMs?: number;
  error?: string;
  permissionDenied?: boolean;
}

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Extract a Chrome host permission origin pattern (e.g. `http://localhost:11434/*`)
 * from an HTTP/HTTPS URL. Returns `null` for invalid or unsupported protocols.
 */
export function getOriginPattern(baseUrl: string): string | null {
  try {
    const parsed = new URL(baseUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}

/**
 * Normalize a configured base URL into an OpenAI-compatible `/v1/chat/completions` URL.
 * Handles:
 * - `http://localhost:11434` -> `http://localhost:11434/v1/chat/completions`
 * - `http://localhost:11434/v1` -> `http://localhost:11434/v1/chat/completions`
 * - `http://localhost:11434/v1/` -> `http://localhost:11434/v1/chat/completions`
 * - `http://localhost:11434/v1/chat/completions` -> unchanged
 */
export function normalizeChatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported endpoint protocol: ${parsed.protocol}`);
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  if (normalizedPath.endsWith('/v1/chat/completions')) {
    return `${parsed.origin}${normalizedPath}`;
  }
  if (normalizedPath.endsWith('/v1')) {
    return `${parsed.origin}${normalizedPath}/chat/completions`;
  }
  return `${parsed.origin}${normalizedPath}/v1/chat/completions`;
}

interface ChatCompletionsResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

/**
 * Service for local/custom OpenAI-compatible inference endpoints (Ollama, llama.cpp, LM Studio).
 * Uses `optional_host_permissions` (`chrome.permissions`) before making network requests.
 */
export class OpenAICompatibleAIService {
  private static instance: OpenAICompatibleAIService;

  private constructor() {}

  static getInstance(): OpenAICompatibleAIService {
    if (!OpenAICompatibleAIService.instance) {
      OpenAICompatibleAIService.instance = new OpenAICompatibleAIService();
    }
    return OpenAICompatibleAIService.instance;
  }

  /**
   * Check whether Chrome host permission is granted for the endpoint's origin.
   */
  async hasHostPermission(baseUrl: string): Promise<boolean> {
    const originPattern = getOriginPattern(baseUrl);
    if (!originPattern) {
      return false;
    }
    if (typeof chrome === 'undefined' || !chrome.permissions?.contains) {
      return false;
    }
    try {
      return await chrome.permissions.contains({ origins: [originPattern] });
    } catch {
      return false;
    }
  }

  /**
   * Request Chrome host permission for the endpoint's origin (must be called from a user gesture).
   */
  async requestHostPermission(baseUrl: string): Promise<boolean> {
    const originPattern = getOriginPattern(baseUrl);
    if (!originPattern) {
      return false;
    }
    if (typeof chrome === 'undefined' || !chrome.permissions?.request) {
      return false;
    }
    try {
      return await chrome.permissions.request({ origins: [originPattern] });
    } catch {
      return false;
    }
  }

  /**
   * Check if the local endpoint is configured and has host permission.
   */
  async checkAvailability(configOverride?: Partial<LocalEndpointConfig>): Promise<{
    available: boolean;
    status: string;
    reason?: string;
    permissionMissing?: boolean;
  }> {
    const config = await this.resolveConfig(configOverride);
    const validationError = this.validateConfig(config);
    if (validationError) {
      return {
        available: false,
        status: 'unconfigured',
        reason: validationError,
      };
    }

    const hasPermission = await this.hasHostPermission(config.baseUrl);
    if (!hasPermission) {
      return {
        available: false,
        status: 'permission_required',
        reason: `Host permission not granted for ${getOriginPattern(config.baseUrl)}`,
        permissionMissing: true,
      };
    }

    return {
      available: true,
      status: 'available',
      reason: 'Local OpenAI-compatible endpoint configured',
    };
  }

  /**
   * Test connectivity to the configured (or overridden) local endpoint for Settings UI verification.
   */
  async testConnection(
    configOverride?: Partial<LocalEndpointConfig>,
    options?: TestConnectionOptions
  ): Promise<TestConnectionResult> {
    const config = await this.resolveConfig(configOverride);
    const validationError = this.validateConfig(config);
    if (validationError) {
      return { ok: false, error: validationError };
    }

    let hasPermission = await this.hasHostPermission(config.baseUrl);
    if (!hasPermission && options?.requestPermission) {
      hasPermission = await this.requestHostPermission(config.baseUrl);
    }
    if (!hasPermission) {
      return {
        ok: false,
        permissionDenied: true,
        error: `Host permission is required for ${getOriginPattern(config.baseUrl)}`,
      };
    }

    const start = Date.now();
    try {
      await this.requestCompletion(config, 'Reply with OK.', {
        maxTokens: 5,
        timeoutMs: options?.timeoutMs ?? 10_000,
      });
      return {
        ok: true,
        latencyMs: Date.now() - start,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async generateSessionName(tabs: SessionTab[]): Promise<{
    success: boolean;
    name?: string;
    error?: string;
  }> {
    const tabInfo = extractRelevantTabInfo(tabs, 10);
    if (tabInfo.length === 0) {
      return { success: false, error: 'No relevant tabs to analyze' };
    }

    try {
      const content = await this.runPrompt(buildSessionNamePrompt(tabInfo));
      const name = cleanSessionName(content);
      if (!name) {
        return { success: false, error: 'Empty or invalid response for session name' };
      }
      return { success: true, name };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async generateSessionSummary(tabs: SessionTab[]): Promise<{
    success: boolean;
    summary?: string;
    error?: string;
  }> {
    const tabInfo = extractRelevantTabInfo(tabs, 20);
    if (tabInfo.length === 0) {
      return { success: false, error: 'No relevant tabs to analyze' };
    }

    try {
      const content = await this.runPrompt(buildSessionSummaryPrompt(tabInfo));
      const summary = cleanSessionSummary(content);
      if (!summary) {
        return { success: false, error: 'Empty or invalid response for session summary' };
      }
      return { success: true, summary };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async generateSessionTags(tabs: SessionTab[]): Promise<{
    success: boolean;
    tags?: string[];
    error?: string;
  }> {
    const tabInfo = extractRelevantTabInfo(tabs, 10);
    if (tabInfo.length === 0) {
      return { success: false, error: 'No relevant tabs to analyze' };
    }

    try {
      const content = await this.runPrompt(buildSessionTagsPrompt(tabInfo));
      const tags = cleanSessionTags(content);
      if (tags.length === 0) {
        return { success: false, error: 'Empty or invalid response for session tags' };
      }
      return { success: true, tags };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  // Private helpers

  private async resolveConfig(
    override?: Partial<LocalEndpointConfig>
  ): Promise<LocalEndpointConfig> {
    const settings = await SettingsService.getInstance().getSettings();
    return {
      ...settings.ai.localEndpoint,
      ...override,
    };
  }

  private validateConfig(config: LocalEndpointConfig): string | null {
    if (!config.baseUrl || !config.baseUrl.trim()) {
      return 'Local endpoint URL is not configured';
    }
    if (!getOriginPattern(config.baseUrl)) {
      return 'Local endpoint URL must be a valid http:// or https:// URL';
    }
    if (!config.model || !config.model.trim()) {
      return 'Local endpoint model is not configured';
    }
    return null;
  }

  private async runPrompt(prompt: string): Promise<string> {
    const config = await this.resolveConfig();
    const validationError = this.validateConfig(config);
    if (validationError) {
      throw new Error(validationError);
    }

    const hasPermission = await this.hasHostPermission(config.baseUrl);
    if (!hasPermission) {
      throw new Error(`Host permission not granted for ${getOriginPattern(config.baseUrl)}`);
    }

    return this.requestCompletion(config, prompt, { timeoutMs: DEFAULT_TIMEOUT_MS });
  }

  private async requestCompletion(
    config: LocalEndpointConfig,
    prompt: string,
    options: { maxTokens?: number; timeoutMs: number }
  ): Promise<string> {
    const endpointUrl = normalizeChatCompletionsUrl(config.baseUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    const apiKey = config.apiKey?.trim();
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    const body: Record<string, unknown> = {
      model: config.model.trim(),
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.3,
    };
    if (options.maxTokens !== undefined) {
      body.max_tokens = options.maxTokens;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs);

    try {
      const response = await fetch(endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const detail = typeof response.text === 'function' ? await response.text().catch(() => '') : '';
        throw new Error(
          `Endpoint returned HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`
        );
      }

      const data = (await response.json()) as ChatCompletionsResponse;
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || content.trim().length === 0) {
        throw new Error('Endpoint returned an empty completion');
      }

      return content;
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
