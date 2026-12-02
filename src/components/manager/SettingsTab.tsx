import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  useExportSettings,
  useImportSettings,
  useResetSettings,
  useSettings,
  useUpdateSettings,
} from '../../hooks/useSettings';
import { ChromeAIService } from '../../services/ai/ChromeAIService';
import {
  getOriginPattern,
  OpenAICompatibleAIService,
  type TestConnectionResult,
} from '../../services/ai/OpenAICompatibleAIService';
import { downloadFile } from '../../lib/download';
import type { BTMSSettings, DeepPartial } from '../../types/settings';
import { ConfirmDialog } from '../ConfirmDialog';
import { Spinner } from './Spinner';
import { ToggleSwitch } from './ToggleSwitch';
import type { NotifyFn } from './Toast';

interface SettingsTabProps {
  onNotify: NotifyFn;
}

interface ChromeAIStatusState {
  checking: boolean;
  available: boolean;
  status: string;
  reason?: string;
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

function getExtensionVersion(): string {
  try {
    return chrome.runtime?.getManifest?.()?.version ?? 'Unknown';
  } catch {
    return 'Unknown';
  }
}

export function SettingsTab({ onNotify }: SettingsTabProps) {
  const { data: settings, isLoading } = useSettings();
  const updateSettingsMutation = useUpdateSettings();
  const resetSettingsMutation = useResetSettings();
  const exportSettingsMutation = useExportSettings();
  const importSettingsMutation = useImportSettings();

  // Debounced local state for text/slider inputs
  const [excludeUrlsText, setExcludeUrlsText] = useState('');
  const lastSavedExcludeKeyRef = useRef<string>('');

  const [localBaseUrl, setLocalBaseUrl] = useState('');
  const [localModel, setLocalModel] = useState('');
  const [localApiKey, setLocalApiKey] = useState('');
  const lastSavedEndpointKeyRef = useRef<string>('');

  const [intervalMinutes, setIntervalMinutes] = useState(15);
  const [maxSnapshots, setMaxSnapshots] = useState(20);

  // Timers for debounced writes
  const excludeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endpointTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intervalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxSnapshotsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Live Chrome AI status
  const [chromeAIStatus, setChromeAIStatus] = useState<ChromeAIStatusState>({
    checking: true,
    available: false,
    status: 'checking',
  });

  // Local endpoint permission & connection test state
  const [hasHostPermission, setHasHostPermission] = useState<boolean | null>(null);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);

  // Reset confirmation dialog
  const [isResetDialogOpen, setIsResetDialogOpen] = useState(false);

  // Sync external settings changes into local state without clobbering active typing
  useEffect(() => {
    if (!settings) return;

    const incomingExcludeKey = JSON.stringify(settings.privacy.excludeUrls);
    if (incomingExcludeKey !== lastSavedExcludeKeyRef.current) {
      lastSavedExcludeKeyRef.current = incomingExcludeKey;
      setExcludeUrlsText(settings.privacy.excludeUrls.join('\n'));
    }

    const incomingEndpointKey = JSON.stringify(settings.ai.localEndpoint);
    if (incomingEndpointKey !== lastSavedEndpointKeyRef.current) {
      lastSavedEndpointKeyRef.current = incomingEndpointKey;
      setLocalBaseUrl(settings.ai.localEndpoint.baseUrl);
      setLocalModel(settings.ai.localEndpoint.model);
      setLocalApiKey(settings.ai.localEndpoint.apiKey);
    }

    setIntervalMinutes(settings.snapshots.intervalMinutes);
    setMaxSnapshots(settings.snapshots.maxSnapshots);
  }, [settings]);

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      if (excludeTimerRef.current) clearTimeout(excludeTimerRef.current);
      if (endpointTimerRef.current) clearTimeout(endpointTimerRef.current);
      if (intervalTimerRef.current) clearTimeout(intervalTimerRef.current);
      if (maxSnapshotsTimerRef.current) clearTimeout(maxSnapshotsTimerRef.current);
    };
  }, []);

  const refreshChromeAIStatus = useCallback(async () => {
    setChromeAIStatus((prev) => ({ ...prev, checking: true }));
    try {
      const result = await ChromeAIService.getInstance().checkAvailability();
      setChromeAIStatus({
        checking: false,
        available: result.available,
        status: result.status,
        reason: result.reason,
      });
    } catch (error) {
      setChromeAIStatus({
        checking: false,
        available: false,
        status: 'error',
        reason: error instanceof Error ? error.message : 'Unable to check Chrome AI status',
      });
    }
  }, []);

  useEffect(() => {
    void refreshChromeAIStatus();
  }, [refreshChromeAIStatus]);

  // Check host permission whenever local endpoint URL changes
  useEffect(() => {
    if (settings?.ai.provider !== 'local') return;
    let cancelled = false;

    const checkPermission = async () => {
      const origin = getOriginPattern(localBaseUrl);
      if (!origin) {
        if (!cancelled) setHasHostPermission(false);
        return;
      }
      const granted = await OpenAICompatibleAIService.getInstance().hasHostPermission(localBaseUrl);
      if (!cancelled) setHasHostPermission(granted);
    };

    void checkPermission();
    return () => {
      cancelled = true;
    };
  }, [settings?.ai.provider, localBaseUrl]);

  const applySettingUpdate = useCallback(
    (updates: DeepPartial<BTMSSettings>) => {
      updateSettingsMutation.mutate(updates, {
        onError: (error) => {
          onNotify(
            `Failed to save settings: ${error instanceof Error ? error.message : 'Unknown error'}`,
            'error'
          );
        },
      });
    },
    [updateSettingsMutation, onNotify]
  );

  const handleExcludeUrlsChange = (value: string) => {
    setExcludeUrlsText(value);
    if (excludeTimerRef.current) clearTimeout(excludeTimerRef.current);

    excludeTimerRef.current = setTimeout(() => {
      const parsed = value
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      lastSavedExcludeKeyRef.current = JSON.stringify(parsed);
      applySettingUpdate({ privacy: { excludeUrls: parsed } });
    }, 400);
  };

  const scheduleEndpointSave = (next: { baseUrl: string; model: string; apiKey: string }) => {
    if (endpointTimerRef.current) clearTimeout(endpointTimerRef.current);
    setTestResult(null);

    endpointTimerRef.current = setTimeout(() => {
      lastSavedEndpointKeyRef.current = JSON.stringify(next);
      applySettingUpdate({ ai: { localEndpoint: next } });
    }, 400);
  };

  const handleIntervalChange = (value: number) => {
    setIntervalMinutes(value);
    if (intervalTimerRef.current) clearTimeout(intervalTimerRef.current);
    intervalTimerRef.current = setTimeout(() => {
      applySettingUpdate({ snapshots: { intervalMinutes: value } });
    }, 300);
  };

  const handleMaxSnapshotsChange = (value: number) => {
    setMaxSnapshots(value);
    if (maxSnapshotsTimerRef.current) clearTimeout(maxSnapshotsTimerRef.current);
    maxSnapshotsTimerRef.current = setTimeout(() => {
      applySettingUpdate({ snapshots: { maxSnapshots: value } });
    }, 300);
  };

  const handleGrantHostPermission = async () => {
    const origin = getOriginPattern(localBaseUrl);
    if (!origin) {
      onNotify('Enter a valid http:// or https:// Base URL first.', 'error');
      return;
    }

    const granted = await OpenAICompatibleAIService.getInstance().requestHostPermission(localBaseUrl);
    setHasHostPermission(granted);
    if (granted) {
      onNotify(`Host permission granted for ${origin}.`, 'success');
    } else {
      onNotify(`Host permission was not granted for ${origin}.`, 'error');
    }
  };

  const handleTestConnection = async () => {
    setIsTestingConnection(true);
    setTestResult(null);
    try {
      const result = await OpenAICompatibleAIService.getInstance().testConnection(
        {
          baseUrl: localBaseUrl,
          model: localModel,
          apiKey: localApiKey,
        },
        { requestPermission: true }
      );
      setTestResult(result);
      if (result.ok) {
        setHasHostPermission(true);
        onNotify(
          `Connection succeeded${result.latencyMs !== undefined ? ` (${result.latencyMs} ms)` : ''}.`,
          'success'
        );
      } else {
        onNotify(`Connection failed: ${result.error || 'Unknown error'}`, 'error');
      }
    } finally {
      setIsTestingConnection(false);
    }
  };

  const handleExportSettings = async () => {
    try {
      const jsonString = await exportSettingsMutation.mutateAsync();
      downloadFile({
        content: jsonString,
        filename: `btms-settings-${new Date().toISOString().split('T')[0]}.json`,
        mimeType: 'application/json',
      });
      onNotify('Exported settings to JSON.', 'success');
    } catch (error) {
      onNotify(
        `Failed to export settings: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    }
  };

  const handleImportSettings = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    try {
      const jsonString = await readFileAsText(file);
      await importSettingsMutation.mutateAsync(jsonString);
      onNotify('Settings imported successfully.', 'success');
    } catch (error) {
      onNotify(
        `Failed to import settings: ${error instanceof Error ? error.message : 'Invalid JSON file'}`,
        'error'
      );
    }
  };

  const handleConfirmReset = async () => {
    try {
      await resetSettingsMutation.mutateAsync();
      onNotify('Settings reset to defaults.', 'success');
    } catch (error) {
      onNotify(
        `Failed to reset settings: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    } finally {
      setIsResetDialogOpen(false);
    }
  };

  if (isLoading || !settings) {
    return (
      <div className="flex min-h-[300px] items-center justify-center rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
        <Spinner size="lg" label="Loading settings..." />
      </div>
    );
  }

  const extensionVersion = getExtensionVersion();
  const originPattern = getOriginPattern(localBaseUrl);

  return (
    <div className="space-y-6">
      {/* Appearance */}
      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Appearance</h2>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <label htmlFor="settings-theme" className="text-sm font-medium text-gray-700 dark:text-gray-300">
              Theme
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Choose your preferred color scheme across the Side Panel and Manager.
            </p>
          </div>
          <select
            id="settings-theme"
            value={settings.appearance.theme}
            onChange={(e) =>
              applySettingUpdate({
                appearance: { theme: e.target.value as BTMSSettings['appearance']['theme'] },
              })
            }
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>
      </section>

      {/* Capture & Restore */}
      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-800 space-y-5">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          Capture &amp; Restore
        </h2>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <label
              htmlFor="settings-default-scope"
              className="text-sm font-medium text-gray-700 dark:text-gray-300"
            >
              Default Capture Scope
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Capture only the current window or all open windows by default.
            </p>
          </div>
          <select
            id="settings-default-scope"
            value={settings.capture.defaultScope}
            onChange={(e) =>
              applySettingUpdate({
                capture: { defaultScope: e.target.value as 'current' | 'all' },
              })
            }
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
          >
            <option value="current">Current window</option>
            <option value="all">All windows</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-gray-100 pt-4 dark:border-gray-700">
          <div>
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Lazy Restore</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Reopen tabs in a discarded state until clicked to reduce memory usage.
            </p>
          </div>
          <ToggleSwitch
            label="Lazy Restore"
            checked={settings.restore.lazyLoad}
            onChange={(checked) => applySettingUpdate({ restore: { lazyLoad: checked } })}
          />
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-gray-100 pt-4 dark:border-gray-700">
          <div>
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
              Restore Tab Groups
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Recreate saved Tab Group titles and colors when restoring a Session.
            </p>
          </div>
          <ToggleSwitch
            label="Restore Tab Groups"
            checked={settings.restore.restoreTabGroups}
            onChange={(checked) => applySettingUpdate({ restore: { restoreTabGroups: checked } })}
          />
        </div>
      </section>

      {/* AI Enrichment */}
      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-800 space-y-5">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">AI Enrichment</h2>

        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
              Automatic AI Enrichment
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Generate a Session name, summary, and tags asynchronously after saving.
            </p>
          </div>
          <ToggleSwitch
            label="Automatic AI Enrichment"
            checked={settings.ai.autoEnrich}
            onChange={(checked) => applySettingUpdate({ ai: { autoEnrich: checked } })}
          />
        </div>

        <div className="flex flex-col gap-3 border-t border-gray-100 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-gray-700">
          <div>
            <label
              htmlFor="settings-ai-provider"
              className="text-sm font-medium text-gray-700 dark:text-gray-300"
            >
              AI Provider
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Select the inference provider for AI Enrichment.
            </p>
          </div>
          <select
            id="settings-ai-provider"
            value={settings.ai.provider}
            onChange={(e) =>
              applySettingUpdate({
                ai: { provider: e.target.value as BTMSSettings['ai']['provider'] },
              })
            }
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
          >
            <option value="chrome">Chrome Built-in</option>
            <option value="local">Local OpenAI-compatible</option>
            <option value="fallback">Rule-based</option>
          </select>
        </div>

        {/* Live Chrome AI Status */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-gray-200 bg-gray-50 px-4 py-3 text-xs dark:border-gray-700 dark:bg-gray-900/50">
          <div className="flex items-center gap-2">
            <span className="font-medium text-gray-700 dark:text-gray-300">
              Chrome Built-in AI Status:
            </span>
            {chromeAIStatus.checking ? (
              <span className="inline-flex items-center gap-1.5 text-gray-500 dark:text-gray-400">
                <Spinner size="sm" label="Checking Chrome AI" />
                Checking…
              </span>
            ) : (
              <span
                className={`font-medium ${
                  chromeAIStatus.available
                    ? 'text-green-700 dark:text-green-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {chromeAIStatus.reason || chromeAIStatus.status}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={refreshChromeAIStatus}
            disabled={chromeAIStatus.checking}
            className="rounded border border-gray-300 bg-white px-2.5 py-1 font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            Refresh Status
          </button>
        </div>

        {/* Local OpenAI-Compatible Endpoint Configuration */}
        {settings.ai.provider === 'local' && (
          <div className="space-y-4 rounded-md border border-gray-200 bg-gray-50/70 p-4 dark:border-gray-700 dark:bg-gray-900/40">
            <div>
              <label
                htmlFor="local-base-url"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
              >
                Base URL
              </label>
              <input
                id="local-base-url"
                type="text"
                value={localBaseUrl}
                onChange={(e) => {
                  const nextBaseUrl = e.target.value;
                  setLocalBaseUrl(nextBaseUrl);
                  scheduleEndpointSave({
                    baseUrl: nextBaseUrl,
                    model: localModel,
                    apiKey: localApiKey,
                  });
                }}
                placeholder="http://localhost:11434/v1"
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
              />
            </div>

            <div>
              <label
                htmlFor="local-model"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
              >
                Model
              </label>
              <input
                id="local-model"
                type="text"
                value={localModel}
                onChange={(e) => {
                  const nextModel = e.target.value;
                  setLocalModel(nextModel);
                  scheduleEndpointSave({
                    baseUrl: localBaseUrl,
                    model: nextModel,
                    apiKey: localApiKey,
                  });
                }}
                placeholder="qwen2.5:7b"
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
              />
            </div>

            <div>
              <label
                htmlFor="local-api-key"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
              >
                API Key (optional)
              </label>
              <input
                id="local-api-key"
                type="password"
                value={localApiKey}
                onChange={(e) => {
                  const nextApiKey = e.target.value;
                  setLocalApiKey(nextApiKey);
                  scheduleEndpointSave({
                    baseUrl: localBaseUrl,
                    model: localModel,
                    apiKey: nextApiKey,
                  });
                }}
                placeholder="Optional bearer token"
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleGrantHostPermission}
                disabled={!originPattern}
                className="rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
              >
                {hasHostPermission ? 'Host Permission Granted' : 'Grant Host Permission'}
              </button>

              <button
                type="button"
                onClick={handleTestConnection}
                disabled={isTestingConnection}
                className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {isTestingConnection && <Spinner size="sm" label="Testing connection" />}
                <span>{isTestingConnection ? 'Testing…' : 'Test Connection'}</span>
              </button>

              {testResult && (
                <span
                  className={`text-xs font-medium ${
                    testResult.ok
                      ? 'text-green-700 dark:text-green-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {testResult.ok
                    ? `Connection succeeded${testResult.latencyMs !== undefined ? ` (${testResult.latencyMs} ms)` : ''}`
                    : testResult.error}
                </span>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Snapshots */}
      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-800 space-y-5">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Snapshots</h2>

        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
              Enable Automatic Snapshots
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Automatically capture recovery Snapshots separately from your saved Sessions.
            </p>
          </div>
          <ToggleSwitch
            label="Enable Automatic Snapshots"
            checked={settings.snapshots.enabled}
            onChange={(checked) => applySettingUpdate({ snapshots: { enabled: checked } })}
          />
        </div>

        {settings.snapshots.enabled && (
          <div className="space-y-5 border-t border-gray-100 pt-4 dark:border-gray-700">
            <div>
              <label
                htmlFor="settings-snapshot-interval"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
              >
                Snapshot Interval: {intervalMinutes} minutes
              </label>
              <input
                id="settings-snapshot-interval"
                type="range"
                min={1}
                max={60}
                value={intervalMinutes}
                onChange={(e) => handleIntervalChange(parseInt(e.target.value, 10))}
                className="w-full h-2 rounded-lg bg-gray-200 accent-blue-600 cursor-pointer dark:bg-gray-700"
              />
              <div className="mt-1 flex justify-between text-xs text-gray-500 dark:text-gray-400">
                <span>1 min</span>
                <span>30 min</span>
                <span>60 min</span>
              </div>
            </div>

            <div>
              <label
                htmlFor="settings-max-snapshots"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
              >
                Maximum Snapshots Kept: {maxSnapshots}
              </label>
              <input
                id="settings-max-snapshots"
                type="range"
                min={5}
                max={100}
                step={5}
                value={maxSnapshots}
                onChange={(e) => handleMaxSnapshotsChange(parseInt(e.target.value, 10))}
                className="w-full h-2 rounded-lg bg-gray-200 accent-blue-600 cursor-pointer dark:bg-gray-700"
              />
              <div className="mt-1 flex justify-between text-xs text-gray-500 dark:text-gray-400">
                <span>5</span>
                <span>50</span>
                <span>100</span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Privacy */}
      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-800 space-y-5">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Privacy</h2>

        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
              Include Incognito Windows
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Allow capturing tabs from incognito windows when saving Sessions or Snapshots.
            </p>
          </div>
          <ToggleSwitch
            label="Include Incognito Windows"
            checked={settings.privacy.saveIncognito}
            onChange={(checked) => applySettingUpdate({ privacy: { saveIncognito: checked } })}
          />
        </div>

        <div className="border-t border-gray-100 pt-4 dark:border-gray-700">
          <label
            htmlFor="settings-excluded-urls"
            className="block text-sm font-medium text-gray-700 dark:text-gray-300"
          >
            Excluded URLs
          </label>
          <p className="mt-1 mb-2 text-xs text-gray-500 dark:text-gray-400">
            URLs matching these patterns will be excluded from Sessions and Snapshots (one pattern
            per line, e.g. <code className="font-mono">*://localhost/*</code>).
          </p>
          <textarea
            id="settings-excluded-urls"
            rows={4}
            value={excludeUrlsText}
            onChange={(e) => handleExcludeUrlsChange(e.target.value)}
            placeholder={'*://localhost/*\n*://internal.company.com/*'}
            className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 font-mono text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
          />
        </div>
      </section>

      {/* Data */}
      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-800 space-y-4">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Data</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Back up or restore your preferences as JSON, or reset all settings to their defaults.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleExportSettings}
            disabled={exportSettingsMutation.isPending}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {exportSettingsMutation.isPending ? 'Exporting…' : 'Export Settings'}
          </button>

          <label className="inline-flex cursor-pointer items-center rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600">
            <span>{importSettingsMutation.isPending ? 'Importing…' : 'Import Settings'}</span>
            <input
              type="file"
              accept=".json"
              aria-label="Import Settings"
              className="sr-only"
              onChange={handleImportSettings}
              disabled={importSettingsMutation.isPending}
            />
          </label>

          <button
            type="button"
            onClick={() => setIsResetDialogOpen(true)}
            disabled={resetSettingsMutation.isPending}
            className="rounded-md border border-red-200 bg-white px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/50 dark:bg-gray-800 dark:text-red-400 dark:hover:bg-red-900/30"
          >
            Reset to Defaults
          </button>
        </div>
      </section>

      {/* About */}
      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">About BTMS</h2>
        <dl className="mt-4 divide-y divide-gray-100 text-sm dark:divide-gray-700">
          <div className="flex items-center justify-between py-2">
            <dt className="text-gray-600 dark:text-gray-400">Extension</dt>
            <dd className="font-medium text-gray-900 dark:text-gray-100">
              Better Tab Management System
            </dd>
          </div>
          <div className="flex items-center justify-between py-2">
            <dt className="text-gray-600 dark:text-gray-400">Version</dt>
            <dd className="font-mono font-medium text-gray-900 dark:text-gray-100">
              {extensionVersion}
            </dd>
          </div>
        </dl>
      </section>

      <ConfirmDialog
        isOpen={isResetDialogOpen}
        onClose={() => setIsResetDialogOpen(false)}
        onConfirm={handleConfirmReset}
        title="Reset Settings to Defaults"
        message="Are you sure you want to reset all BTMS settings to their default values? Your saved Sessions and Snapshots will not be affected."
        confirmLabel="Confirm Reset"
        variant="danger"
      />
    </div>
  );
}
