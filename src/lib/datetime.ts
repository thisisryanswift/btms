/**
 * Date and time formatting utilities for BTMS
 * Provides consistent date formatting across the application
 */

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString();
}

function formatDateTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString();
}

function isToday(timestamp: number): boolean {
  const today = new Date();
  const date = new Date(timestamp);

  return today.toDateString() === date.toDateString();
}

function isYesterday(timestamp: number): boolean {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);

  const date = new Date(timestamp);
  return yesterday.toDateString() === date.toDateString();
}

/**
 * Format a timestamp for file naming (ISO format, safe for filenames)
 */
export function formatForFilename(timestamp: number = Date.now()): string {
  return new Date(timestamp).toISOString().replace(/[:.]/g, '-');
}

/**
 * Format timestamp with smart relative display (shows "Today", "Yesterday", or date)
 */
export function formatSmartDate(timestamp: number): string {
  if (isToday(timestamp)) {
    return `Today at ${formatTime(timestamp)}`;
  }

  if (isYesterday(timestamp)) {
    return `Yesterday at ${formatTime(timestamp)}`;
  }

  return formatDateTime(timestamp);
}