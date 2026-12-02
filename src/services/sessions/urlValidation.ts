/**
 * Safe URL scheme validation for imported/edited Session tabs.
 * Allows http:, https:, and chrome-extension: only.
 * Rejects javascript:, data:, file:, chrome:, blob:, vbscript:, etc.
 */

const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'chrome-extension:']);

export function isSafeUrl(url: unknown): url is string {
  if (typeof url !== 'string') {
    return false;
  }
  const trimmed = url.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return SAFE_URL_PROTOCOLS.has(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
}
