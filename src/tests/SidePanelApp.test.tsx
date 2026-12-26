import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SidePanelApp } from '../components/SidePanelApp';
import { SESSIONS_STORAGE_KEY, SETTINGS_STORAGE_KEY } from '../lib/constants';
import { DEFAULT_SETTINGS, type BTMSSettings } from '../types/settings';
import type { Session } from '../types/session';
import * as enrichmentModule from '../services/ai/enrichment';
import * as restoreModule from '../services/sessions/restore';
import * as operationsModule from '../services/sessions/operations';
import * as downloadModule from '../lib/download';

type StorageChangeListener = (
  changes: { [key: string]: chrome.storage.StorageChange },
  areaName: string
) => void;

function makeSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now();
  return {
    id: 'session-1',
    name: 'Morning Research',
    summary: 'Docs and issues',
    tags: ['work', 'research'],
    windows: [
      {
        id: 1,
        focused: true,
        incognito: false,
        state: 'normal',
        tabs: [
          {
            id: 101,
            savedId: 'tab-1',
            index: 0,
            url: 'https://developer.chrome.com/docs',
            title: 'Chrome Docs',
            favicon: 'https://developer.chrome.com/favicon.ico',
            pinned: false,
            active: true,
            groupId: 7,
            groupColor: 'blue',
            groupTitle: 'Docs',
          },
        ],
      },
    ],
    tabCount: 1,
    windowCount: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function renderSidePanel(queryClient: QueryClient) {
  return render(
    <QueryClientProvider client={queryClient}>
      <SidePanelApp />
    </QueryClientProvider>
  );
}

describe('SidePanelApp', () => {
  let listeners: Set<StorageChangeListener>;
  let localStore: Record<string, unknown>;
  let syncStore: Record<string, unknown>;
  let queryClient: QueryClient;

  function emitStorageChange(
    changes: { [key: string]: chrome.storage.StorageChange },
    areaName: 'local' | 'sync'
  ) {
    for (const listener of Array.from(listeners)) {
      listener(changes, areaName);
    }
  }

  beforeEach(() => {
    vi.clearAllMocks();
    listeners = new Set();
    localStore = {};
    syncStore = {
      [SETTINGS_STORAGE_KEY]: structuredClone(DEFAULT_SETTINGS),
    };
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    // Mock matchMedia for useApplyTheme
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    vi.mocked(chrome.storage.onChanged.addListener).mockImplementation((fn: any) => {
      listeners.add(fn);
    });
    vi.mocked(chrome.storage.onChanged.removeListener).mockImplementation((fn: any) => {
      listeners.delete(fn);
    });

    vi.mocked(chrome.storage.local.get).mockImplementation(async (keys?: any) => {
      if (typeof keys === 'string') {
        return keys in localStore ? { [keys]: localStore[keys] } : {};
      }
      return { ...localStore };
    });
    vi.mocked(chrome.storage.local.set).mockImplementation(async (items: Record<string, unknown>) => {
      Object.assign(localStore, items);
    });

    vi.mocked(chrome.storage.sync.get).mockImplementation(async (keys?: any) => {
      if (typeof keys === 'string') {
        return keys in syncStore ? { [keys]: syncStore[keys] } : {};
      }
      return { ...syncStore };
    });

    vi.mocked(chrome.runtime.getURL).mockImplementation((path: string) => `chrome-extension://btms/${path}`);
    vi.mocked(chrome.tabs.create).mockResolvedValue({ id: 999 } as any);
  });

  it('renders Search and Sessions inline immediately with zero nested modal', async () => {
    const session = makeSession();
    localStore[SESSIONS_STORAGE_KEY] = [session];

    renderSidePanel(queryClient);

    expect(screen.getByPlaceholderText(/Search Sessions/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /View Saved Sessions/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Morning Research')).toBeInTheDocument();
    });
    // Singular counts for 1 tab / 1 window
    expect(screen.getByText('1 tab')).toBeInTheDocument();
    expect(screen.getByText('1 window')).toBeInTheDocument();
  });

  it('initializes scope toggle from settings.capture.defaultScope and passes scope on Save & Save & Close', async () => {
    const customSettings: BTMSSettings = structuredClone(DEFAULT_SETTINGS);
    customSettings.capture.defaultScope = 'all';
    syncStore[SETTINGS_STORAGE_KEY] = customSettings;
    localStore[SESSIONS_STORAGE_KEY] = [];

    const saved = makeSession({ id: 'saved-1', name: 'example.com (2 tabs)' });
    const saveSpy = vi.spyOn(operationsModule, 'saveSession').mockImplementation(async (opts) => {
      opts?.onSaved?.(saved);
      return saved;
    });
    const saveAndCloseSpy = vi.spyOn(operationsModule, 'saveAndCloseSession').mockImplementation(async (opts) => {
      opts?.onSaved?.(saved);
      return saved;
    });
    const enrichSpy = vi.spyOn(enrichmentModule, 'enrichSessionInBackground').mockResolvedValue(saved);

    renderSidePanel(queryClient);

    const allBtn = screen.getByRole('button', { name: 'All Windows' });
    const currentBtn = screen.getByRole('button', { name: 'Current Window' });

    await waitFor(() => {
      expect(allBtn).toHaveAttribute('aria-pressed', 'true');
      expect(currentBtn).toHaveAttribute('aria-pressed', 'false');
    });

    // Save with 'all' scope
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(expect.objectContaining({ scope: 'all' }));
      expect(enrichSpy).toHaveBeenCalledWith(saved);
      expect(screen.getByRole('status')).toHaveTextContent('Saved "example.com (2 tabs)"');
    });

    // Switch to Current Window and click Save & Close
    fireEvent.click(currentBtn);
    expect(currentBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Save & Close' }));

    await waitFor(() => {
      expect(saveAndCloseSpy).toHaveBeenCalledWith(expect.objectContaining({ scope: 'current' }));
      expect(screen.getByRole('status')).toHaveTextContent('Saved and closed "example.com (2 tabs)"');
    });
  });

  it('opens the Manager tab when Open Manager is clicked', () => {
    localStore[SESSIONS_STORAGE_KEY] = [];
    renderSidePanel(queryClient);

    fireEvent.click(screen.getByRole('button', { name: 'Open Manager' }));
    expect(chrome.tabs.create).toHaveBeenCalledWith({
      url: 'chrome-extension://btms/options.html#sessions',
    });
  });

  it('performs 1-click Restore in new window and surfaces restore errors via toast', async () => {
    const session = makeSession();
    localStore[SESSIONS_STORAGE_KEY] = [session];

    const restoreSpy = vi
      .spyOn(restoreModule, 'restoreSessionById')
      .mockResolvedValueOnce({
        session,
        restoredWindowIds: [42],
        restoredTabCount: 1,
      })
      .mockRejectedValueOnce(new Error('Window creation failed'));

    renderSidePanel(queryClient);

    await waitFor(() => expect(screen.getByText('Morning Research')).toBeInTheDocument());

    // 1-click Restore (no confirmation modal)
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(restoreSpy).toHaveBeenCalledWith('session-1', { target: 'new-window' });
      expect(screen.getByRole('status')).toHaveTextContent('Restored "Morning Research"');
    });

    // Second click triggers error and surfaces alert toast
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Restore failed: Window creation failed');
    });
  });

  it('supports overflow menu actions: Open in current window, Update with current window, Add current tab, Re-run AI, Export JSON, Delete', async () => {
    const session = makeSession();
    localStore[SESSIONS_STORAGE_KEY] = [session];

    const restoreSpy = vi.spyOn(restoreModule, 'restoreSessionById').mockResolvedValue({
      session,
      restoredWindowIds: [1],
      restoredTabCount: 1,
    });
    const updateWinSpy = vi
      .spyOn(operationsModule, 'updateSessionWithCurrentWindow')
      .mockResolvedValue(session);
    const addTabSpy = vi
      .spyOn(operationsModule, 'addCurrentTabToSession')
      .mockResolvedValue(session);
    const enrichSpy = vi
      .spyOn(enrichmentModule, 'enrichSessionInBackground')
      .mockResolvedValue(session);
    const downloadSpy = vi.spyOn(downloadModule, 'downloadJson').mockImplementation(() => {});

    renderSidePanel(queryClient);
    await waitFor(() => expect(screen.getByText('Morning Research')).toBeInTheDocument());

    const openMenu = () => {
      fireEvent.click(screen.getByRole('button', { name: /More actions for Morning Research/i }));
    };

    // Open in current window
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in current window' }));
    await waitFor(() => {
      expect(restoreSpy).toHaveBeenCalledWith('session-1', { target: 'current-window' });
    });

    // Update with current window
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Update with current window' }));
    await waitFor(() => {
      expect(updateWinSpy).toHaveBeenCalledWith('session-1');
    });

    // Add current tab
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add current tab' }));
    await waitFor(() => {
      expect(addTabSpy).toHaveBeenCalledWith('session-1');
    });

    // Re-run AI
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Re-run AI' }));
    await waitFor(() => {
      expect(enrichSpy).toHaveBeenCalledWith(session, { force: true });
    });

    // Export JSON
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Export JSON' }));
    expect(downloadSpy).toHaveBeenCalledWith(
      expect.stringContaining(session.name),
      expect.stringMatching(/^btms-session-morning_research-.*\.json$/)
    );

    // Delete via ConfirmDialog
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(localStore[SESSIONS_STORAGE_KEY]).toEqual([]);
    });
  });

  it('expands tab & Tab Group preview and falls back cleanly on favicon error', async () => {
    const session = makeSession();
    localStore[SESSIONS_STORAGE_KEY] = [session];

    renderSidePanel(queryClient);
    await waitFor(() => expect(screen.getByText('Morning Research')).toBeInTheDocument());

    const expandBtn = screen.getByRole('button', { name: /Expand Morning Research/i });
    fireEvent.click(expandBtn);

    expect(screen.getByText('Chrome Docs')).toBeInTheDocument();
    expect(screen.getByText('Docs')).toBeInTheDocument();

    const img = document.querySelector('img');
    expect(img).toBeTruthy();
    fireEvent.error(img!);

    expect(screen.getByTestId('favicon-fallback')).toBeInTheDocument();
  });

  it('distinguishes empty library from empty search/filter results', async () => {
    localStore[SESSIONS_STORAGE_KEY] = [];
    renderSidePanel(queryClient);

    await waitFor(() => {
      expect(screen.getByText('No Sessions yet')).toBeInTheDocument();
    });

    // Now push a session via storage.onChanged
    const session = makeSession();
    localStore[SESSIONS_STORAGE_KEY] = [session];
    act(() => {
      emitStorageChange(
        { [SESSIONS_STORAGE_KEY]: { newValue: [session] } },
        'local'
      );
    });

    await waitFor(() => {
      expect(screen.getByText('Morning Research')).toBeInTheDocument();
    });

    // Search for non-matching query
    const searchInput = screen.getByPlaceholderText(/Search Sessions/i);
    fireEvent.change(searchInput, { target: { value: 'zzzz-no-match' } });

    expect(screen.getByText('No Sessions match your search or filters')).toBeInTheDocument();
    expect(screen.queryByText('No Sessions yet')).not.toBeInTheDocument();

    // Clear filters brings Session back
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Morning Research')).toBeInTheDocument();
  });
});
