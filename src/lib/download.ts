import { formatForFilename } from './datetime';

/** Save JSON text as a file through the browser's downloads */
export function downloadJson(json: string, filename: string): void {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();

    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
}

/**
 * Generate a safe filename from a string
 * Replaces non-alphanumeric characters with underscores
 */
export function sanitizeFilename(name: string): string {
    return name.replace(/[^a-z0-9]/gi, '_').toLowerCase();
}

/** `<prefix>-YYYY-MM-DD.json` */
export function generateDatedFilename(prefix: string): string {
    return `${prefix}-${formatForFilename().split('T')[0]}.json`;
}

/**
 * Generate a timestamped filename for session exports
 */
export function generateExportFilename(sessionName: string): string {
    return generateDatedFilename(`btms-session-${sanitizeFilename(sessionName)}`);
}
