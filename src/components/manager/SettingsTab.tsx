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
  type LocalEndpointConfig,
  type TestConnectionResult,
} from '../../services/ai/OpenAICompatibleAIService';
import { downloadJson, generateDatedFilename } from '../../lib/download';
import { getErrorMessage } from '../../lib/errors';
import type { BTMSSettings, DeepPartial } from '../../types/settings';
import { ConfirmDialog } from '../ConfirmDialog';
import { Spinner } from './Spinner';
import { ToggleRow } from './ToggleSwitch';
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

const EMPTY_ENDPOINT: LocalEndpointConfig = { baseUrl: '', model: '', apiKey: '' };

const ENDPOINT_FIELDS = [
  {
    key: 'baseUrl',
    id: 'local-base-url',
    label: 'Base URL',
    type: 'text',
    placeholder: 'http://localhost:11434/v1',
  },
  { key: 'model', id: 'local-model', label: 'Model', type: 'text', placeholder: 'qwen2.5:7b' },
  {
    key: 'apiKey',
    id: 'local-api-key',
    label: 'API Key (optional)',
    type: 'password',
    placeholder: 'Optional bearer token',
  },
] as const;

/** Returns a function that runs only the last callback given within `delayMs` */
function useDebounced(delayMs: number) {
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timerRef.current), []);

  return (callback: () => void) => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(callback, delayMs);
  };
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

  const [endpoint, setEndpoint] = useState<LocalEndpointConfig>(EMPTY_ENDPOINT);
  const lastSavedEndpointKeyRef = useRef<string>('');

  const [intervalMinutes, setIntervalMinutes] = useState(15);
  const [maxSnapshots, setMaxSnapshots] = useState(20);

  const saveExcludeUrlsLater = useDebounced(400);
  const saveEndpointLater = useDebounced(400);
  const saveIntervalLater = useDebounced(300);
  const saveMaxSnapshotsLater = useDebounced(300);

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
      setEndpoint(settings.ai.localEndpoint);
    }

    setIntervalMinutes(settings.snapshots.intervalMinutes);
    setMaxSnapshots(settings.snapshots.maxSnapshots);
  }, [settings]);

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
        reason: getErrorMessage(error, 'Unable to check Chrome AI status'),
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
      const origin = getOriginPattern(endpoint.baseUrl);
      if (!origin) {
        if (!cancelled) setHasHostPermission(false);
        return;
      }
      const granted = await OpenAICompatibleAIService.getInstance().hasHostPermission(endpoint.baseUrl);
      if (!cancelled) setHasHostPermission(granted);
    };

    void checkPermission();
    return () => {
      cancelled = true;
    };
  }, [settings?.ai.provider, endpoint.baseUrl]);

  const applySettingUpdate = useCallback(
    (updates: DeepPartial<BTMSSettings>) => {
      updateSettingsMutation.mutate(updates, {
        onError: (error) => {
          onNotify(
            `Failed to save settings: ${getErrorMessage(error)}`,
            'error'
          );
        },
      });
    },
    [updateSettingsMutation, onNotify]
  );

  const handleExcludeUrlsChange = (value: string) => {
    setExcludeUrlsText(value);
    saveExcludeUrlsLater(() => {
      const parsed = value
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      lastSavedExcludeKeyRef.current = JSON.stringify(parsed);
      applySettingUpdate({ privacy: { excludeUrls: parsed } });
    });
  };

  const handleEndpointChange = (next: LocalEndpointConfig) => {
    setEndpoint(next);
    setTestResult(null);
    saveEndpointLater(() => {
      lastSavedEndpointKeyRef.current = JSON.stringify(next);
      applySettingUpdate({ ai: { localEndpoint: next } });
    });
  };

  const handleIntervalChange = (value: number) => {
    setIntervalMinutes(value);
    saveIntervalLater(() => applySettingUpdate({ snapshots: { intervalMinutes: value } }));
  };

  const handleMaxSnapshotsChange = (value: number) => {
    setMaxSnapshots(value);
    saveMaxSnapshotsLater(() => applySettingUpdate({ snapshots: { maxSnapshots: value } }));
  };

  const handleGrantHostPermission = async () => {
    const origin = getOriginPattern(endpoint.baseUrl);
    if (!origin) {
      onNotify('Enter a valid http:// or https:// Base URL first.', 'error');
      return;
    }

    const granted = await OpenAICompatibleAIService.getInstance().requestHostPermission(endpoint.baseUrl);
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
        endpoint,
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
      downloadJson(jsonString, generateDatedFilename('btms-settings'));
      onNotify('Exported settings to JSON.', 'success');
    } catch (error) {
      onNotify(
        `Failed to export settings: ${getErrorMessage(error)}`,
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
      const jsonString = await file.text();
      await importSettingsMutation.mutateAsync(jsonString);
      onNotify('Settings imported successfully.', 'success');
    } catch (error) {
      onNotify(
        `Failed to import settings: ${getErrorMessage(error, 'Invalid JSON file')}`,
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
        `Failed to reset settings: ${getErrorMessage(error)}`,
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
  const originPattern = getOriginPattern(endpoint.baseUrl);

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

        <ToggleRow
          label="Lazy Restore"
          description="Reopen tabs in a discarded state until clicked to reduce memory usage."
          checked={settings.restore.lazyLoad}
          onChange={(checked) => applySettingUpdate({ restore: { lazyLoad: checked } })}
          divider
        />

        <ToggleRow
          label="Restore Tab Groups"
          description="Recreate saved Tab Group titles and colors when restoring a Session."
          checked={settings.restore.restoreTabGroups}
          onChange={(checked) => applySettingUpdate({ restore: { restoreTabGroups: checked } })}
          divider
        />
      </section>

      {/* AI Enrichment */}
      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-800 space-y-5">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">AI Enrichment</h2>

        <ToggleRow
          label="Automatic AI Enrichment"
          description="Generate a Session name, summary, and tags asynchronously after saving."
          checked={settings.ai.autoEnrich}
          onChange={(checked) => applySettingUpdate({ ai: { autoEnrich: checked } })}
        />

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
            {ENDPOINT_FIELDS.map((field) => (
              <div key={field.key}>
                <label
                  htmlFor={field.id}
                  className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                >
                  {field.label}
                </label>
                <input
                  id={field.id}
                  type={field.type}
                  value={endpoint[field.key]}
                  onChange={(e) => handleEndpointChange({ ...endpoint, [field.key]: e.target.value })}
                  placeholder={field.placeholder}
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
                />
              </div>
            ))}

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

        <ToggleRow
          label="Enable Automatic Snapshots"
          description="Automatically capture recovery Snapshots separately from your saved Sessions."
          checked={settings.snapshots.enabled}
          onChange={(checked) => applySettingUpdate({ snapshots: { enabled: checked } })}
        />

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

        <ToggleRow
          label="Include Incognito Windows"
          description="Allow capturing tabs from incognito windows when saving Sessions or Snapshots."
          checked={settings.privacy.saveIncognito}
          onChange={(checked) => applySettingUpdate({ privacy: { saveIncognito: checked } })}
        />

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
