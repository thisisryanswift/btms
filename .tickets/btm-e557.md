---
id: btm-e557
status: closed
deps: [btm-5w8u, btm-675r, btm-oezu]
links: []
created: 2026-12-02T15:20:09Z
type: task
priority: 1
assignee: Ryan Swift
parent: btm-sakb
tags: [ui-sidepanel]
---
# Redesign Side Panel as inline daily hub (remove nested modal)

## Goal
Replace the cramped Popup-in-SidePanel + nested modal flow with a purpose-built Side Panel daily hub for intentional Session management.

## Scope
- Replace `Popup.tsx` flow rendered by `entrypoints/sidepanel/main.tsx` with a real Side Panel layout:
  - **Top Action Bar**: primary **Save** button, **Save & Close** button, **Current Window / All Windows** scope toggle (initialized from `settings.capture.defaultScope`), and a button to open the full-tab **Manager**.
  - **Inline Search & Filter**: `SearchBar` + tag filter directly in the Side Panel (no "View Saved Sessions" modal).
  - **Inline Session List**: scannable Session cards with:
    - Name, relative/smart timestamp, singular/plural tab & window counts, tags, and subtle AI enrichment indicator when enriching.
    - Primary 1-click **Restore** (new window) button.
    - Overflow menu: **Open in current window**, **Update with current window**, **Add current tab**, **Re-run AI**, **Edit**, **Export JSON**, **Delete** (via `ConfirmDialog`).
    - Expandable tab & Tab Group preview with favicon `onError` fallback.
- Fix existing UI bugs:
  - `SessionEditModal.tsx`: reset form state when `isOpen` changes; hoist `AIGenerateButton` out of render body.
  - Ephemeral toast feedback for Save / Restore / Update / Error (no permanently stuck `"Session saved"` banner; surface restore errors).
  - Accurate empty states distinguishing "No Sessions yet" from "No Sessions match your search/filters".
  - Accessible `Modal` (`role="dialog"`, `aria-modal`, `aria-label` on close) and `Dropdown` (no nested `<button>` inside clickable `<div>`, Escape key support).

## Acceptance Criteria
- [ ] Clicking the extension icon opens the Side Panel with Search and Sessions immediately visible (zero nested modals).
- [ ] Save, Save & Close, Current/All Windows toggle, 1-click Restore, Update with current window, and Add current tab all work end-to-end.
- [ ] New Snapshots or edits made in the Manager appear immediately via `chrome.storage.onChanged`.
- [ ] `npm run typecheck`, `npm run test:run`, and `npm run build` pass.


## Notes

**2026-12-02T16:16:21Z**

Verified 1ef927f: npm run typecheck (0 errors), npm run test:run (16 files, 128/128 passed), npm run build (clean MV3 build).
