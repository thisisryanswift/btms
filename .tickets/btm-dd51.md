---
id: btm-dd51
status: closed
deps: [btm-5w8u, btm-675r, btm-oezu]
links: []
created: 2026-12-02T15:20:10Z
type: task
priority: 1
assignee: Ryan Swift
parent: btm-sakb
tags: [ui-manager]
---
# Build unified Full-Tab Manager (Sessions, Snapshots & Settings)

## Goal
Replace `entrypoints/options.open-in-tab/` with a unified full-tab **Manager** (`Sessions | Snapshots | Settings`) for deep organization, Snapshot recovery, and clean Settings management.

## Scope
- Unify full-tab entrypoint (`entrypoints/options.open-in-tab/` -> Manager app opened by `chrome.runtime.openOptionsPage()` and Side Panel links, supporting hash/query tab selection like `#sessions`, `#snapshots`, `#settings`).
- **Sessions Tab**:
  - Spacious layout showing Sessions with AI summaries, tags, search/filter, and bulk actions.
  - Per-tab editing inside a Session (open single tab, remove individual tab from Session, view Tab Groups).
  - Import/Export JSON using `ImportExportService` + `downloadFile` with proper inline/toast feedback (no `alert()`/`confirm()`).
- **Snapshots Tab**:
  - Chronological list of automatic recovery Snapshots badged by trigger (`Window Closed`, `Browser Startup`, `Periodic`).
  - Expandable window/tab preview, 1-click **Restore**, **Promote to Session**, and **Delete** / **Clear Snapshots**.
- **Settings Tab**:
  - Only wired-up settings (zero dead knobs):
    - Appearance: Theme (`light` | `dark` | `system`)
    - Capture & Restore: Default Scope (`current` | `all`), Lazy Restore toggle, Restore Tab Groups toggle
    - AI Enrichment: Auto-enrich toggle, Provider (`Chrome Built-in` | `Local OpenAI-compatible` | `Rule-based`), Local endpoint inputs (`baseUrl`, `model`, optional `apiKey`) with `chrome.permissions.request` button & **Test Connection** button, live Chrome AI status check
    - Snapshots: Enabled toggle, Interval slider (debounced), Max Snapshots cap
    - Privacy: Excluded URLs textarea (fixed local state + debounced save so pressing Enter/newlines works!), Save Incognito toggle
    - Data: Import/Export Settings (with real error/success toasts and resetting file input value) + Reset to Defaults (via `ConfirmDialog`)
    - About: version read from `chrome.runtime.getManifest().version` (no hardcoded `0.2.0` / `Development`).
  - Replace invisible DaisyUI spinner with a real Tailwind spinner; add `role="switch"` / `aria-checked` on toggles.

## Acceptance Criteria
- [ ] `chrome.runtime.openOptionsPage()` and Side Panel "Open Manager" link open the unified Manager on the appropriate tab.
- [ ] Users can browse, restore, and promote Snapshots to Sessions.
- [ ] Users can remove individual tabs from a Session and import/export JSON with clear feedback.
- [ ] Excluded URLs textarea supports multi-line editing (Enter key works) and all inputs debounce writes to `chrome.storage.sync`.
- [ ] Every setting shown in the UI is wired end-to-end; zero `alert()`/`confirm()` calls or DaisyUI classes remain.
- [ ] `npm run typecheck`, `npm run test:run`, and `npm run build` pass.


## Notes

**2026-12-02T16:19:51Z**

Verified 09035c9: npm run typecheck (0 errors), npm run test:run (17 files, 142/142 passed), npm run build (clean MV3 build).
