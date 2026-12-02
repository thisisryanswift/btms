---
id: btm-675r
status: closed
deps: [btm-udss, btm-5w8u]
links: []
created: 2026-12-02T15:20:08Z
type: task
priority: 1
assignee: Ryan Swift
parent: btm-sakb
tags: [recovery]
---
# Fix MV3 background service worker & implement Live State Snapshot recovery

## Goal
Fix all Manifest V3 service worker lifecycle bugs and implement TSM-style Live State recovery for closed windows and browser crashes/exits (ADR-0001).

## Scope
- Refactor `entrypoints/background.ts`:
  - Register ALL Chrome event listeners (`action.onClicked`, `alarms.onAlarm`, `runtime.onStartup`, `runtime.onInstalled`, `windows.onRemoved`, `tabs.onCreated/Updated/Removed`, `storage.onChanged`) **synchronously at top level** before any `await`.
  - Load settings via `SettingsService` (no duplicate hardcoded `loadSettings`/`deepMerge`) and await settings inside event handlers so alarms never race on service worker wake.
- Implement **Live State** tracking (`live_state` in `chrome.storage.local`):
  - Debounced update on tab/window mutations capturing current normal windows/tabs/groups (respecting `excludeUrls` and `saveIncognito`).
- Implement **Snapshot** promotion & retention:
  - `windows.onRemoved`: look up the closed window in `live_state`; if it has meaningful tabs (not just a single new tab), save as a `Snapshot` (`trigger: 'window_close'`).
  - `chrome.runtime.onStartup`: promote the previous run's `live_state` into a `Snapshot` (`trigger: 'startup'`) if non-empty and not identical to the latest Snapshot, then refresh `live_state`.
  - `chrome.alarms` (`periodic`): capture open windows, skip if tab URLs are identical to the most recent Snapshot (diff-deduped), save with `trigger: 'periodic'`.
  - Enforce rolling cap (`settings.snapshots.maxSnapshots`) on `snapshots`.
- Add helper/action to **promote a Snapshot to a Session** (copies into `sessions` with a new UUID and triggers optional AI Enrichment).
- Unit tests for Live State diffing, window-close promotion, startup recovery, periodic dedup, and rolling cap enforcement.

## Acceptance Criteria
- [ ] Zero event listeners registered after an `await` in `entrypoints/background.ts`.
- [ ] Closing a window with tabs creates a `window_close` Snapshot from `live_state`.
- [ ] Restarting Chrome promotes the prior `live_state` once via `chrome.runtime.onStartup` (never on service worker wake-ups).
- [ ] Periodic alarms await settings, skip unchanged browser state, and prune Snapshots beyond `maxSnapshots`.
- [ ] `npm run typecheck` and `npm run test:run` pass.


## Notes

**2026-12-02T16:05:56Z**

Verified 32c9eb0: npm run typecheck (0 errors), npm run test:run (14 files, 115/115 passed), npm run build (clean MV3 build).
