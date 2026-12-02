import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  SESSIONS_STORAGE_KEY,
  SNAPSHOTS_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
} from '../lib/constants';
import { DEFAULT_SETTINGS, type BTMSSettings } from '../types/settings';
import type { Session, Snapshot } from '../types/session';
import { ManagerApp } from '../components/manager/ManagerApp';

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function renderManager(queryClient = createQueryClient()) {
  return render(
    <QueryClientProvider client={queryClient}>
      <ManagerApp />
    </QueryClientProvider>
  );
}

describe('ManagerApp', () => {
  let localStore: Record<string, unknown>;
  let syncStore: Record<string, unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
    localStore = {
      [SESSIONS_STORAGE_KEY]: [] as Session[],
      [SNAPSHOTS_STORAGE_KEY]: [] as Snapshot[],
    };
    syncStore = {
      [SETTINGS_STORAGE_KEY]: structuredClone(DEFAULT_SETTINGS) as BTMSSettings,
    };

    // Reset URL hash and query params
    window.history.replaceState(null, '', '/options.html');

    // Mock matchMedia for useApplyTheme
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    // Mock chrome.runtime.getManifest and chrome.permissions
    (chrome.runtime as any).getManifest = vi.fn(() => ({ version: '1.2.3' }));
    (chrome as any).permissions = {
      contains: vi.fn().mockResolvedValue(false),
      request: vi.fn().mockResolvedValue(true),
    };

    vi.mocked(chrome.storage.local.get).mockImplementation(async (keys?: any) => {
      if (typeof keys === 'string') {
        return keys in localStore ? { [keys]: structuredClone(localStore[keys]) } : {};
      }
      return structuredClone(localStore);
    });

    vi.mocked(chrome.storage.local.set).mockImplementation(async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) {
        localStore[k] = structuredClone(v);
      }
    });

    vi.mocked(chrome.storage.sync.get).mockImplementation(async (keys?: any) => {
      if (typeof keys === 'string') {
        return keys in syncStore ? { [keys]: structuredClone(syncStore[keys]) } : {};
      }
      return structuredClone(syncStore);
    });

    vi.mocked(chrome.storage.sync.set).mockImplementation(async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) {
        syncStore[k] = structuredClone(v);
      }
    });

    vi.mocked(LanguageModel.availability).mockResolvedValue('available');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Tab navigation & hash/query routing', () => {
    it('defaults to the Sessions tab when no hash or query param is set', async () => {
      renderManager();

      const sessionsTab = await screen.findByRole('tab', { name: /sessions/i });
      expect(sessionsTab).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('tab', { name: /snapshots/i })).toHaveAttribute('aria-selected', 'false');
      expect(screen.getByRole('tab', { name: /settings/i })).toHaveAttribute('aria-selected', 'false');
    });

    it('opens on Snapshots tab when URL hash is #snapshots', async () => {
      window.history.replaceState(null, '', '/options.html#snapshots');
      renderManager();

      const snapshotsTab = await screen.findByRole('tab', { name: /snapshots/i });
      expect(snapshotsTab).toHaveAttribute('aria-selected', 'true');
    });

    it('opens on Settings tab when URL query is ?tab=settings', async () => {
      window.history.replaceState(null, '', '/options.html?tab=settings');
      renderManager();

      const settingsTab = await screen.findByRole('tab', { name: /settings/i });
      expect(settingsTab).toHaveAttribute('aria-selected', 'true');
    });

    it('switches tabs on click and updates URL hash', async () => {
      renderManager();

      const snapshotsTab = await screen.findByRole('tab', { name: /snapshots/i });
      fireEvent.click(snapshotsTab);

      expect(snapshotsTab).toHaveAttribute('aria-selected', 'true');
      expect(window.location.hash).toBe('#snapshots');

      const settingsTab = screen.getByRole('tab', { name: /settings/i });
      fireEvent.click(settingsTab);

      expect(settingsTab).toHaveAttribute('aria-selected', 'true');
      expect(window.location.hash).toBe('#settings');
    });

    it('responds to hashchange events', async () => {
      renderManager();

      await screen.findByRole('tab', { name: /sessions/i });
      window.location.hash = '#settings';
      fireEvent(window, new HashChangeEvent('hashchange'));

      await waitFor(() => {
        expect(screen.getByRole('tab', { name: /settings/i })).toHaveAttribute('aria-selected', 'true');
      });
    });
  });

  describe('Sessions tab', () => {
    const sampleSession: Session = {
      id: 'session-1',
      name: 'Research Docs',
      summary: 'Reading TypeScript and React documentation',
      tags: ['dev', 'docs'],
      windowCount: 1,
      tabCount: 2,
      createdAt: Date.now() - 60_000,
      updatedAt: Date.now() - 60_000,
      windows: [
        {
          id: 10,
          focused: true,
          incognito: false,
          state: 'normal',
          tabs: [
            {
              id: 101,
              index: 0,
              url: 'https://react.dev',
              title: 'React Docs',
              pinned: false,
              active: true,
              groupId: 5,
              groupTitle: 'Frontend',
              groupColor: 'blue',
            },
            {
              id: 102,
              index: 1,
              url: 'https://www.typescriptlang.org',
              title: 'TypeScript',
              pinned: true,
              active: false,
            },
          ],
        },
      ],
    };

    it('renders sessions with summary, tags, and allows expanding to view Tab Groups, open a tab, and remove an individual tab', async () => {
      localStore[SESSIONS_STORAGE_KEY] = [structuredClone(sampleSession)];
      vi.mocked(chrome.tabs.create).mockResolvedValue({ id: 999 } as any);

      renderManager();

      expect(await screen.findByText('Research Docs')).toBeInTheDocument();
      expect(screen.getByText('Reading TypeScript and React documentation')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'dev' })).toBeInTheDocument();

      // Expand tabs
      fireEvent.click(screen.getByRole('button', { name: /tabs/i }));

      expect(await screen.findByText('React Docs')).toBeInTheDocument();
      expect(screen.getByText('TypeScript')).toBeInTheDocument();
      expect(screen.getByText('Frontend')).toBeInTheDocument();

      // Open a single tab
      const openButtons = screen.getAllByRole('button', { name: /open tab/i });
      fireEvent.click(openButtons[0]);
      await waitFor(() => {
        expect(chrome.tabs.create).toHaveBeenCalledWith({
          url: 'https://react.dev',
          active: false,
        });
      });

      // Remove individual tab from Session
      const removeButtons = screen.getAllByRole('button', { name: /remove tab/i });
      fireEvent.click(removeButtons[0]);

      await waitFor(() => {
        expect(screen.queryByText('React Docs')).not.toBeInTheDocument();
      });
      expect(screen.getByText('TypeScript')).toBeInTheDocument();
      expect(await screen.findByText(/removed tab/i)).toBeInTheDocument();
    });

    it('supports bulk selection and deletion via ConfirmDialog without window.confirm', async () => {
      const confirmSpy = vi.spyOn(window, 'confirm');
      localStore[SESSIONS_STORAGE_KEY] = [
        structuredClone(sampleSession),
        {
          ...structuredClone(sampleSession),
          id: 'session-2',
          name: 'Design Inspiration',
          tags: ['design'],
        },
      ];

      renderManager();

      await screen.findByText('Research Docs');
      expect(screen.getByText('Design Inspiration')).toBeInTheDocument();

      fireEvent.click(screen.getByLabelText(/select research docs/i));
      fireEvent.click(screen.getByRole('button', { name: /delete selected/i }));

      // ConfirmDialog should appear
      const dialogConfirmBtn = await screen.findByRole('button', { name: /confirm delete/i });
      fireEvent.click(dialogConfirmBtn);

      await waitFor(() => {
        expect(screen.queryByText('Research Docs')).not.toBeInTheDocument();
      });
      expect(screen.getByText('Design Inspiration')).toBeInTheDocument();
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it('imports and exports sessions JSON with toast feedback and zero alert() calls', async () => {
      const alertSpy = vi.spyOn(window, 'alert');
      const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
      const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
      const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      localStore[SESSIONS_STORAGE_KEY] = [structuredClone(sampleSession)];
      renderManager();

      await screen.findByText('Research Docs');

      // Export all sessions
      fireEvent.click(screen.getByRole('button', { name: /export all/i }));
      await waitFor(() => {
        expect(createObjectURLSpy).toHaveBeenCalled();
        expect(anchorClickSpy).toHaveBeenCalled();
      });
      expect(await screen.findByRole('status')).toHaveTextContent(/exported/i);

      // Import sessions JSON
      const importPayload = JSON.stringify({
        version: '1.0.0',
        sessions: [
          {
            name: 'Imported Session',
            tags: ['imported'],
            windows: [
              {
                id: 1,
                focused: true,
                incognito: false,
                state: 'normal',
                tabs: [
                  {
                    id: 1,
                    index: 0,
                    url: 'https://example.com',
                    title: 'Example',
                    pinned: false,
                    active: true,
                  },
                ],
              },
            ],
          },
        ],
      });

      const fileInput = screen.getByLabelText(/import json/i) as HTMLInputElement;
      const file = new File([importPayload], 'sessions.json', { type: 'application/json' });
      Object.defineProperty(file, 'text', {
        value: async () => importPayload,
      });

      fireEvent.change(fileInput, { target: { files: [file] } });

      expect(await screen.findByText('Imported Session')).toBeInTheDocument();
      expect(await screen.findByText(/1 session imported/i)).toBeInTheDocument();
      expect(alertSpy).not.toHaveBeenCalled();

      createObjectURLSpy.mockRestore();
      revokeObjectURLSpy.mockRestore();
      anchorClickSpy.mockRestore();
    });
  });

  describe('Snapshots tab', () => {
    const sampleSnapshots: Snapshot[] = [
      {
        id: 'snap-1',
        trigger: 'window_close',
        createdAt: Date.now() - 30_000,
        windowCount: 1,
        tabCount: 2,
        windows: [
          {
            id: 1,
            focused: true,
            incognito: false,
            state: 'normal',
            tabs: [
              {
                id: 11,
                index: 0,
                url: 'https://news.ycombinator.com',
                title: 'Hacker News',
                pinned: false,
                active: true,
              },
              {
                id: 12,
                index: 1,
                url: 'https://github.com',
                title: 'GitHub',
                pinned: false,
                active: false,
              },
            ],
          },
        ],
      },
      {
        id: 'snap-2',
        trigger: 'startup',
        createdAt: Date.now() - 120_000,
        windowCount: 1,
        tabCount: 1,
        windows: [
          {
            id: 2,
            focused: true,
            incognito: false,
            state: 'normal',
            tabs: [
              {
                id: 21,
                index: 0,
                url: 'https://developer.chrome.com',
                title: 'Chrome Developers',
                pinned: false,
                active: true,
              },
            ],
          },
        ],
      },
      {
        id: 'snap-3',
        trigger: 'periodic',
        createdAt: Date.now() - 300_000,
        windowCount: 1,
        tabCount: 1,
        windows: [
          {
            id: 3,
            focused: true,
            incognito: false,
            state: 'normal',
            tabs: [
              {
                id: 31,
                index: 0,
                url: 'https://vitest.dev',
                title: 'Vitest',
                pinned: false,
                active: true,
              },
            ],
          },
        ],
      },
    ];

    it('renders trigger badges, expandable tab preview, restore, and promote to Session', async () => {
      localStore[SNAPSHOTS_STORAGE_KEY] = structuredClone(sampleSnapshots);
      window.history.replaceState(null, '', '/options.html#snapshots');

      vi.mocked(chrome.windows.create).mockResolvedValue({
        id: 500,
        tabs: [{ id: 501 }],
      } as any);
      vi.mocked(chrome.tabs.create).mockResolvedValue({ id: 502 } as any);

      renderManager();

      const cards = await screen.findAllByRole('article');
      expect(cards).toHaveLength(3);
      expect(within(cards[0]).getByText('Window Closed')).toBeInTheDocument();
      expect(within(cards[1]).getByText('Browser Startup')).toBeInTheDocument();
      expect(within(cards[2]).getByText('Periodic')).toBeInTheDocument();

      // Expand first snapshot preview
      fireEvent.click(within(cards[0]).getByRole('button', { name: /show tabs/i }));

      expect(await screen.findByText('Hacker News')).toBeInTheDocument();
      expect(screen.getByText('GitHub')).toBeInTheDocument();

      // Restore first snapshot
      fireEvent.click(within(cards[0]).getByRole('button', { name: /^restore$/i }));

      await waitFor(() => {
        expect(chrome.windows.create).toHaveBeenCalled();
      });
      expect(await screen.findByText(/restored snapshot/i)).toBeInTheDocument();

      // Promote first snapshot to Session
      fireEvent.click(within(cards[0]).getByRole('button', { name: /promote to session/i }));

      expect(await screen.findByText(/promoted to session/i)).toBeInTheDocument();
      const savedSessions = localStore[SESSIONS_STORAGE_KEY] as Session[];
      expect(savedSessions).toHaveLength(1);
      expect(savedSessions[0].tabCount).toBe(2);
    });

    it('deletes a single Snapshot and clears all Snapshots via ConfirmDialog', async () => {
      const confirmSpy = vi.spyOn(window, 'confirm');
      localStore[SNAPSHOTS_STORAGE_KEY] = structuredClone(sampleSnapshots);
      window.history.replaceState(null, '', '/options.html#snapshots');

      renderManager();

      const initialCards = await screen.findAllByRole('article');
      expect(initialCards).toHaveLength(3);

      // Delete first snapshot
      fireEvent.click(within(initialCards[0]).getByRole('button', { name: /^delete$/i }));
      fireEvent.click(await screen.findByRole('button', { name: /confirm delete/i }));

      await waitFor(() => {
        expect(screen.getAllByRole('article')).toHaveLength(2);
      });
      const remainingCards = screen.getAllByRole('article');
      expect(within(remainingCards[0]).getByText('Browser Startup')).toBeInTheDocument();

      // Clear remaining snapshots
      fireEvent.click(screen.getByRole('button', { name: /clear snapshots/i }));
      fireEvent.click(await screen.findByRole('button', { name: /confirm clear/i }));

      expect(await screen.findByText(/no recovery snapshots yet/i)).toBeInTheDocument();
      expect(confirmSpy).not.toHaveBeenCalled();
    });
  });

  describe('Settings tab', () => {
    it('renders accessible role="switch" toggles, live Chrome AI status, and manifest version in About', async () => {
      window.history.replaceState(null, '', '/options.html#settings');
      renderManager();

      const lazyRestoreSwitch = await screen.findByRole('switch', { name: /lazy restore/i });
      expect(lazyRestoreSwitch).toHaveAttribute('aria-checked', 'true');

      const tabGroupsSwitch = screen.getByRole('switch', { name: /restore tab groups/i });
      expect(tabGroupsSwitch).toHaveAttribute('aria-checked', 'true');

      const autoEnrichSwitch = screen.getByRole('switch', { name: /automatic ai enrichment/i });
      expect(autoEnrichSwitch).toHaveAttribute('aria-checked', 'true');

      const snapshotsSwitch = screen.getByRole('switch', { name: /enable automatic snapshots/i });
      expect(snapshotsSwitch).toHaveAttribute('aria-checked', 'true');

      const incognitoSwitch = screen.getByRole('switch', { name: /include incognito windows/i });
      expect(incognitoSwitch).toHaveAttribute('aria-checked', 'false');

      // Live Chrome AI status
      expect(await screen.findByText(/chrome ai is ready/i)).toBeInTheDocument();

      // Manifest version (not hardcoded 0.2.0 / Development)
      expect(screen.getByText('1.2.3')).toBeInTheDocument();
      expect(screen.queryByText('0.2.0')).not.toBeInTheDocument();
      expect(screen.queryByText('Development')).not.toBeInTheDocument();

      // Toggling a switch updates storage and aria-checked
      fireEvent.click(lazyRestoreSwitch);
      await waitFor(() => {
        expect(lazyRestoreSwitch).toHaveAttribute('aria-checked', 'false');
      });
    });

    it('supports multi-line Excluded URLs editing with newlines preserved and debounced sync writes', async () => {
      window.history.replaceState(null, '', '/options.html#settings');
      renderManager();

      const textarea = (await screen.findByLabelText(/excluded urls/i)) as HTMLTextAreaElement;
      const syncSetCallsBefore = vi.mocked(chrome.storage.sync.set).mock.calls.length;

      // Simulate user typing a URL followed by Enter (trailing newline)
      fireEvent.change(textarea, { target: { value: '*://localhost/*\n' } });
      expect(textarea.value).toBe('*://localhost/*\n');

      // Immediately after typing, debounced write should not have fired yet
      expect(vi.mocked(chrome.storage.sync.set).mock.calls.length).toBe(syncSetCallsBefore);

      // Type second line
      fireEvent.change(textarea, {
        target: { value: '*://localhost/*\n*://internal.example.com/*' },
      });
      expect(textarea.value).toBe('*://localhost/*\n*://internal.example.com/*');

      // After debounce delay, storage.sync.set is called once with parsed lines
      await waitFor(
        () => {
          expect(vi.mocked(chrome.storage.sync.set).mock.calls.length).toBe(
            syncSetCallsBefore + 1
          );
        },
        { timeout: 1500 }
      );

      const savedSettings = syncStore[SETTINGS_STORAGE_KEY] as BTMSSettings;
      expect(savedSettings.privacy.excludeUrls).toEqual([
        '*://localhost/*',
        '*://internal.example.com/*',
      ]);
      // Newline editing still intact in textarea
      expect(textarea.value).toBe('*://localhost/*\n*://internal.example.com/*');
    });

    it('supports local OpenAI-compatible endpoint permission request and Test Connection', async () => {
      syncStore[SETTINGS_STORAGE_KEY] = {
        ...structuredClone(DEFAULT_SETTINGS),
        ai: {
          ...DEFAULT_SETTINGS.ai,
          provider: 'local',
          localEndpoint: {
            baseUrl: 'http://localhost:11434/v1',
            model: 'qwen2.5:7b',
            apiKey: '',
          },
        },
      };
      window.history.replaceState(null, '', '/options.html#settings');

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: 'OK' } }],
        }),
      } as Response);

      renderManager();

      // Grant permission button
      const grantBtn = await screen.findByRole('button', { name: /grant host permission/i });
      fireEvent.click(grantBtn);

      await waitFor(() => {
        expect((chrome as any).permissions.request).toHaveBeenCalledWith({
          origins: ['http://localhost:11434/*'],
        });
      });

      // Now simulate permission granted and click Test Connection
      vi.mocked((chrome as any).permissions.contains).mockResolvedValue(true);
      const testBtn = screen.getByRole('button', { name: /test connection/i });
      fireEvent.click(testBtn);

      const matches = await screen.findAllByText(/connection succeeded/i);
      expect(matches.length).toBeGreaterThanOrEqual(1);
      fetchSpy.mockRestore();
    });

    it('imports/exports settings with toast feedback, resets file input, and resets to defaults via ConfirmDialog without alert/confirm', async () => {
      const alertSpy = vi.spyOn(window, 'alert');
      const confirmSpy = vi.spyOn(window, 'confirm');
      window.history.replaceState(null, '', '/options.html#settings');

      renderManager();

      // Invalid import shows error toast (not alert)
      const importInput = (await screen.findByLabelText(/import settings/i)) as HTMLInputElement;
      const badFile = new File(['not-json'], 'bad.json', { type: 'application/json' });
      Object.defineProperty(badFile, 'text', { value: async () => 'not-json' });

      fireEvent.change(importInput, { target: { files: [badFile] } });

      expect(await screen.findByRole('alert')).toHaveTextContent(/failed to import settings/i);
      expect(importInput.value).toBe('');
      expect(alertSpy).not.toHaveBeenCalled();

      // Reset to defaults via ConfirmDialog (not window.confirm)
      fireEvent.click(screen.getByRole('button', { name: /reset to defaults/i }));
      fireEvent.click(await screen.findByRole('button', { name: /confirm reset/i }));

      expect(await screen.findByText(/settings reset to defaults/i)).toBeInTheDocument();
      expect(confirmSpy).not.toHaveBeenCalled();
    });
  });
});
