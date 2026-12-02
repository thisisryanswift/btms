---
id: btm-udss
status: closed
deps: [btm-1gho]
links: []
created: 2026-12-02T15:20:06Z
type: task
priority: 1
assignee: Ryan Swift
parent: btm-sakb
tags: [foundation]
---
# Split storage model (sessions/snapshots/live_state), prune settings & add cross-context sync

## Goal
Implement the sync-ready `chrome.storage.local` split (ADR-0003), trim `BTMSSettings` to only wired knobs, harden `SettingsService`, and add `chrome.storage.onChanged` reactivity across Background, Side Panel, and Manager.

## Scope
- Update `src/types/session.ts` and `src/lib/storage.ts`:
  - Separate `Session` (stored under `sessions`, sync-ready with `id`, `name`, `summary?`, `tags`, `windows`, `tabCount`, `windowCount`, `createdAt`, `updatedAt`) from `Snapshot` (stored under `snapshots`, with `trigger: 'periodic' | 'window_close' | 'startup'`, `createdAt`, `windows`, `tabCount`, `windowCount`) and `LiveState` (stored under `live_state`).
  - Clean CRUD helpers for `sessions`, `snapshots`, and `live_state`.
- Trim `src/types/settings.ts` & `DEFAULT_SETTINGS` to wired-only settings:
  - `appearance: { theme: 'light' | 'dark' | 'system' }`
  - `capture: { defaultScope: 'current' | 'all' }`
  - `restore: { lazyLoad: boolean; restoreTabGroups: boolean }`
  - `ai: { provider: 'chrome' | 'local' | 'fallback'; autoEnrich: boolean; localEndpoint: { baseUrl: string; model: string; apiKey: string } }`
  - `snapshots: { enabled: boolean; intervalMinutes: number; maxSnapshots: number }`
  - `privacy: { excludeUrls: string[]; saveIncognito: boolean }`
- Harden `SettingsService.ts`: return unsubscribe function from `onSettingsChanged`, clone `DEFAULT_SETTINGS` on fallback/reset, reject `__proto__`/invalid payloads in `importSettings` & `deepMerge`.
- Centralize `QUERY_KEYS` in `src/lib/constants.ts` and wire `chrome.storage.onChanged` listeners in React Query hooks (`useSession.ts`, `useSnapshots.ts`, `useSettings.ts`) with proper cleanup so changes in Background/Manager immediately update an open Side Panel.
- Add unit tests for `src/lib/storage.ts` and `src/services/SettingsService.ts`.

## Acceptance Criteria
- [ ] `sessions`, `snapshots`, and `live_state` are stored under separate keys in `chrome.storage.local`.
- [ ] Zero dead/unwired fields remain in `BTMSSettings`.
- [ ] `chrome.storage.onChanged` invalidates React Query caches across contexts without leaking listeners.
- [ ] Unit tests cover storage CRUD, settings deep-merge/validation/import, and listener cleanup.
- [ ] `npm run typecheck` and `npm run test:run` pass.


## Notes

**2026-12-02T15:44:49Z**

Verified 1ce0f2d: npm run typecheck (0 errors), npm run test:run (4 files, 32/32 passed), npm run build (clean MV3 build).
