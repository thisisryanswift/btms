import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ImportExportService } from '../services/ImportExportService';
import { QUERY_KEYS } from '../lib/constants';
import { downloadFile, generateExportFilename } from '../lib/download';

// Write hooks
export function useExportSessions() {
  return useMutation({
    mutationFn: () => ImportExportService.getInstance().exportSessions(),
    onSuccess: (jsonString) => {
      downloadFile({
        content: jsonString,
        filename: `btms-sessions-${new Date().toISOString().split('T')[0]}.json`,
        mimeType: 'application/json',
      });
    },
    onError: (error: Error) => {
      console.error('❌ Failed to export sessions:', error);
    },
  });
}

export function useExportSingleSession() {
  return useMutation({
    mutationFn: async ({ sessionId, sessionName }: { sessionId: string; sessionName: string }) => {
      const jsonString = await ImportExportService.getInstance().exportSingleSession(sessionId);
      return { jsonString, sessionName };
    },
    onSuccess: ({ jsonString, sessionName }) => {
      downloadFile({
        content: jsonString,
        filename: generateExportFilename(sessionName),
        mimeType: 'application/json',
      });
    },
    onError: (error: Error) => {
      console.error('❌ Failed to export session:', error);
    },
  });
}

export function useImportSessions() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (jsonString: string) =>
      ImportExportService.getInstance().importSessions(jsonString),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sessions });
      return result;
    },
    onError: (error: Error) => {
      console.error('❌ Failed to import sessions:', error);
    },
  });
}
