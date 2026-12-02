---
id: btm-sakb
status: closed
deps: []
links: []
created: 2026-12-02T15:19:13Z
type: epic
priority: 1
assignee: Ryan Swift
tags: [spec]
---
# Spec: BTMS v0.2 — Intentional Session UX, MV3 Recovery & Codebase Cleanup

## Problem
An audit of BTMS revealed significant accumulated kruft and broken core functionality:
- `tsc --noEmit` fails with 45 errors across 17 files; ~65% of unit tests cover dead IndexedDB/`SessionService` code.
- Clicking the toolbar icon opens a cramped Popup UI inside the Side Panel, which then opens a nested modal for sessions.
- Lazy tab restore passes Firefox-only `discarded: true` to Chrome's `chrome.tabs.create` (crashes in Chrome); Tab Groups and pinned state are lost on restore.
- MV3 background worker registers listeners asynchronously, fires "startup" saves on every service worker wake-up, races alarms against settings load, and cannot capture closed windows.
- Chrome AI reuses a single stateful `LanguageModelSession` until context quota overflows, forgets to cache naming, and blocks saves; 11 of 18 settings are dead or ignored.

## Solution
Refactor BTMS around a sharp domain model (`GLOSSARY.md`) and three ADRs (`docs/adr/0001`–`0003`):
1. **Separate Sessions from Snapshots**: Intentional named **Sessions** (future-syncable) live apart from automatic machine-local **Snapshots** and **Live State** in `chrome.storage.local`, with `chrome.storage.onChanged` cross-context reactivity.
2. **Dual-Surface UX**: A fast, inline **Side Panel** (no nested modals) for daily Save / Save & Close / Restore / Update workflows, paired with a unified full-tab **Manager** (`Sessions | Snapshots | Settings`) replacing `options.open-in-tab`.
3. **Real Restore & MV3 Recovery**: Restore pinned tabs, Chrome Tab Groups, and real Lazy Restore (`chrome.tabs.discard()`). Use debounced `Live State` to recover closed windows (`windows.onRemoved`) and browser crashes/exits (`chrome.runtime.onStartup`), plus deduped periodic Snapshots.
4. **Non-Blocking Hybrid AI**: Instant saves with async **AI Enrichment** (name, summary, tags) supporting Chrome Built-in AI (default), optional local OpenAI-compatible endpoints (Ollama/llama.cpp/LM Studio via `optional_host_permissions`), and tightened rule-based fallback.
5. **Aggressive Cleanup**: Remove all dead code, unused dependencies, stale docs/transcripts, and unwired settings; establish a clean `tsc --noEmit` + Vitest baseline.

## References
- Domain language: `GLOSSARY.md`
- Architecture decisions:
  - `docs/adr/0001-live-state-for-mv3-recovery.md`
  - `docs/adr/0002-async-ai-enrichment-and-optional-local-endpoint.md`
  - `docs/adr/0003-chrome-storage-local-with-sync-ready-split.md`

## Acceptance Criteria
- [ ] `npm run typecheck` (`tsc --noEmit`), `npm run test:run`, and `npm run build` all pass with 0 errors.
- [ ] All dead code (`src/services/storage/`, `SessionService.ts`, `entrypoints/popup.bak/`, `SidePanel.tsx`, dead tests/scripts, `docs/sessions/` transcripts) and unused deps are removed.
- [ ] Side Panel shows inline search + Sessions with Save, Save & Close, Current/All Windows toggle, 1-click Restore, and in-place Update/Add Tab actions.
- [ ] Unified Full-Tab Manager provides `Sessions | Snapshots | Settings` tabs with zero dead/unwired settings.
- [ ] Restore preserves pinned tabs, Chrome Tab Groups, and real Lazy Restore (`chrome.tabs.discard()`).
- [ ] MV3 background worker registers listeners synchronously, maintains debounced Live State, recovers closed windows & crashes as Snapshots, and runs deduped periodic Snapshots with rolling retention.
- [ ] AI Enrichment runs non-blocking after save across Chrome Built-in AI, optional local OpenAI-compatible endpoint, and rule-based fallback.

## Out of Scope
- Cloud sync backend implementation (data model is kept sync-ready via UUIDs, `updatedAt`, and `sessions` vs `snapshots` split, but sync adapters are deferred).
- Chrome Web Store listing/onboarding polish.
- Firefox support.
- Migrating legacy local Chrome session data (clean slate approved).


## Notes

**2026-12-02T16:20:51Z**

Verified end-to-end on main (63bed2c): all 7 child slices merged and closed; npm run typecheck (0 errors), npm run test:run (17 files, 142/142 passed), npm run build (chrome-mv3 clean: no popup.html, RGBA icons 16/32/48/128, valid MV3 permissions + optional_host_permissions, sidepanel.html & options.html); dead code/deps/alert/confirm/DaisyUI verified absent.
