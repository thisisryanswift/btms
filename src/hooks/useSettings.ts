import { useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { SettingsService } from '../services/SettingsService';
import type { BTMSSettings, DeepPartial } from '../types/settings';
import { QUERY_KEYS } from '../lib/constants';

// Read hooks
export function useSettings() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const unsubscribe = SettingsService.getInstance().onSettingsChanged(() => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.settings });
    });

    return unsubscribe;
  }, [queryClient]);

  return useQuery({
    queryKey: QUERY_KEYS.settings,
    queryFn: () => SettingsService.getInstance().getSettings(),
    staleTime: 1000 * 60 * 5, // 5 minutes
  });
}

export function useSetting<K extends keyof BTMSSettings>(key: K) {
  const settingsQuery = useSettings();
  return {
    ...settingsQuery,
    data: settingsQuery.data?.[key],
  };
}

// Write hooks
export function useUpdateSettings() {
  const queryClient = useQueryClient();
  const settingsService = SettingsService.getInstance();

  return useMutation({
    mutationFn: (updates: DeepPartial<BTMSSettings>) =>
      settingsService.updateSettings(updates),
    onSuccess: (newSettings) => {
      queryClient.setQueryData(QUERY_KEYS.settings, newSettings);
    },
    onError: (error) => {
      console.error('Failed to update settings:', error);
    },
  });
}

export function useResetSettings() {
  const queryClient = useQueryClient();
  const settingsService = SettingsService.getInstance();

  return useMutation({
    mutationFn: () => settingsService.resetSettings(),
    onSuccess: (newSettings) => {
      queryClient.setQueryData(QUERY_KEYS.settings, newSettings);
    },
    onError: (error) => {
      console.error('Failed to reset settings:', error);
    },
  });
}

// Export/Import hooks
export function useExportSettings() {
  return useMutation({
    mutationFn: () => SettingsService.getInstance().exportSettings(),
    onError: (error) => {
      console.error('Failed to export settings:', error);
    },
  });
}

export function useImportSettings() {
  const queryClient = useQueryClient();
  const settingsService = SettingsService.getInstance();

  return useMutation({
    mutationFn: (jsonString: string) =>
      settingsService.importSettings(jsonString),
    onSuccess: (newSettings) => {
      queryClient.setQueryData(QUERY_KEYS.settings, newSettings);
    },
    onError: (error) => {
      console.error('Failed to import settings:', error);
    },
  });
}
