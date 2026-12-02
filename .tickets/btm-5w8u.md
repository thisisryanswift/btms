---
id: btm-5w8u
status: closed
deps: [btm-udss]
links: []
created: 2026-12-02T15:20:07Z
type: task
priority: 1
assignee: Ryan Swift
parent: btm-sakb
tags: [core-sessions]
---
# Implement Save & Close, in-place Session updates, full Restore (Tab Groups + Lazy Restore) & hardened Import/Export

## Goal
Make core Session capture, update, restore, and import/export rock-solid and faithful to Chrome MV3 APIs.

## Scope
- Capture (`src/services/sessions/capture.ts`):
  - Support `scope: 'current' | 'all'` (defaulting to current window per settings).
  - Escape regex metacharacters safely in `excludeUrls` matching (never throw `SyntaxError`).
  - Cache `chrome.tabGroups.get(groupId)` per capture call to eliminate N+1 API calls.
- Session operations (hooks/service):
  - **Save** (instant save with deterministic fallback name; triggers async AI Enrichment separately).
  - **Save & Close** (capture window/windows, persist Session, then close captured tabs/windows safely — ensuring Chrome stays usable if closing the last window).
  - **Update Session with current window** (replaces Session windows/tabs and bumps `updatedAt`).
  - **Add current tab to Session** (appends active tab to Session and bumps `updatedAt`).
  - Per-tab removal/editing inside a Session.
- Restore (`src/services/sessions/restore.ts` or hook):
  - Default: open in a **new window**; optional target: **current window** (append tabs).
  - Restore `pinned`, `active` tab, and **Chrome Tab Groups** (`chrome.tabs.group()` + `chrome.tabGroups.update()` with title & color) when enabled.
  - Fix **Lazy Restore** for Chrome: create tabs without Firefox's `discarded: true`, avoid leaving an orphan `chrome://newtab`, and discard non-active tabs via `chrome.tabs.discard(tabId)`.
- Harden `ImportExportService.ts`:
  - Allowlist safe URL schemes (`http:`, `https:`, optional `chrome-extension:` — reject `javascript:`, `data:`, `file:`, `chrome:`).
  - Null-safe validation, recompute `tabCount`/`windowCount`, sanitize fields instead of raw spread, deduplicate intra-batch imports, and use `src/lib/download.ts` (`downloadFile`) everywhere.
- Unit tests for capture (regex escaping, group caching, scope), restore (new vs current window, pinned, tab groups, lazy discard), and import/export validation.

## Acceptance Criteria
- [ ] Saving defaults to current window with toggle for all windows; Save & Close persists before closing.
- [ ] Update-in-place and Add-current-tab update `updatedAt` and counts accurately.
- [ ] Restore works in Chrome without `Unexpected property: 'discarded'`, leaves no orphan New Tab, and restores pinned tabs + Chrome Tab Groups.
- [ ] Import rejects malformed/null entries and unsafe URL schemes.
- [ ] `npm run typecheck` and `npm run test:run` pass.


## Notes

**2026-12-02T15:56:27Z**

Verified 9e20651: npm run typecheck (0 errors), npm run test:run (12 files, 93/93 passed), npm run build (clean MV3 build).
