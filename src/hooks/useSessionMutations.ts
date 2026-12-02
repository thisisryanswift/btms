import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Session } from '../types/session';
import { captureAllWindows } from '../services/sessions/capture';
import { generateSessionId } from '../lib/uuid';
import { addSession, deleteSession, getSession, updateSession } from '../lib/storage';
import { QUERY_KEYS } from '../lib/constants';
import { SettingsService } from '../services/SettingsService';
import { AIService } from '../services/ai/AIService';

export function useUpdateSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<Session> }) => {
      await updateSession(id, updates);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to update session:', error);
    },
  });
}

// Session capture using unified capture service
async function captureCurrentSession(options: {
  name?: string;
  activeOnly?: boolean;
  useAINaming?: boolean;
}): Promise<Session> {
  console.log('🚀 Capturing session...');

  // Get current settings
  const settingsService = SettingsService.getInstance();
  const settings = await settingsService.getSettings();

  // Use unified capture function with settings
  const captured = await captureAllWindows({
    excludeIncognito: !settings.privacy.saveIncognito,
    excludeUrls: settings.privacy.excludeUrls,
    includeGroups: true,
  });

  // Flatten tabs for AI naming
  const allTabs = captured.windows.flatMap((w) => w.tabs);

  // Generate AI name if requested and no manual name provided
  let sessionName = options.name;
  if (!sessionName && options.useAINaming) {
    console.log('🤖 Generating AI session name...');
    try {
      const aiService = AIService.getInstance();

      const aiResult = await aiService.generateSessionName(allTabs);
      if (aiResult.success && aiResult.name) {
        sessionName = aiResult.name;
        console.log('✅ Generated AI name:', sessionName, '(using', aiResult.aiType, 'AI)');
      } else {
        console.warn('⚠️ AI naming failed:', aiResult.error);
      }
    } catch (error) {
      console.error('❌ Error during AI naming:', error);
    }
  }

  // Create intentional Session using captured data
  const now = Date.now();
  const session: Session = {
    id: generateSessionId(),
    name: sessionName || `Session ${new Date(now).toLocaleString()}`,
    createdAt: now,
    updatedAt: now,
    tags: [],
    windows: captured.windows,
    tabCount: captured.tabCount,
    windowCount: captured.windowCount,
  };

  // Save to storage using shared utility
  await addSession(session);

  console.log('✅ Session saved:', session.id);
  return session;
}

export function useCaptureCurrentSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: captureCurrentSession,
    onSuccess: () => {
      console.log('🔄 Invalidating sessions cache');
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to capture session:', error);
    },
  });
}

export function useDeleteSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await deleteSession(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
  });
}

export function useRestoreSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      console.log('🔄 Restoring session:', id);

      // Get the session using shared utility
      const session = await getSession(id);

      if (!session) {
        throw new Error('Session not found');
      }

      // Get current settings to check Lazy Restore preference
      const settingsService = SettingsService.getInstance();
      const settings = await settingsService.getSettings();
      const useLazyRestore = settings.restore.lazyLoad;

      console.log('📋 Restoring session with', session.windows.length, 'windows and', session.tabCount, 'tabs');
      console.log('🐌 Lazy Restore:', useLazyRestore ? 'enabled' : 'disabled');

      // Restore each window
      for (const window of session.windows) {
        if (window.tabs.length === 0) continue;

        console.log('🪟 Creating window with', window.tabs.length, 'tabs');

        if (useLazyRestore) {
          // Lazy Restore: Create window first, then add discarded tabs
          const newWindow = await chrome.windows.create({
            focused: window.focused,
            state: window.state,
          });

          if (!newWindow?.id) {
            throw new Error('Failed to create window');
          }

          // Add tabs in discarded state (they won't load until clicked)
          for (const tab of window.tabs) {
            await chrome.tabs.create({
              windowId: newWindow.id,
              url: tab.url,
              active: tab.active,
              discarded: true,
            } as chrome.tabs.CreateProperties);
          }

          console.log('✅ Created window with discarded tabs:', newWindow.id);
        } else {
          // Normal loading: Create window with all tabs at once
          const newWindow = await chrome.windows.create({
            url: window.tabs.map((tab) => tab.url),
            focused: window.focused,
            state: window.state,
          });

          console.log('✅ Created window:', newWindow?.id);
        }
      }

      return session;
    },
    onSuccess: (session) => {
      console.log('✅ Session restored successfully:', session.name);
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
    },
    onError: (error) => {
      console.error('❌ Failed to restore session:', error);
    },
  });
}
