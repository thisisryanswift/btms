---
id: btm-1gho
status: closed
deps: []
links: []
created: 2026-12-02T15:20:05Z
type: task
priority: 1
assignee: Ryan Swift
parent: btm-sakb
tags: [cleanup]
---
# Prune dead code, unused deps, stale docs & fix TypeScript baseline

## Goal
Remove all abandoned code, unused dependencies, stale transcripts/scripts, and fix TypeScript/WXT configuration so `typecheck`, `test:run`, and `build` pass cleanly as the foundation for v0.2.

## Scope
- Delete dead code: `src/services/storage/`, `src/services/sessions/SessionService.ts`, `entrypoints/popup.bak/`, `src/components/SidePanel.tsx`, `src/assets/tailwind.d.ts`, `src/services/index.ts`, `src/services/ai/index.ts`, `src/types/index.ts`, empty dirs (`src/services_storage/`, `src/stores/`).
- Delete dead tests: `src/tests/StorageService.test.ts`, `src/tests/SessionService.test.ts` (which breaks `tsc` repo-wide via `declare global { var chrome }`).
- Remove broken/unused hook methods (`useImportSingleSession`, `useUpdateSetting`, `useSettingsListener`, `useAIStatus`, `useAIInitialization`, `useImportExportStats`, `useSession`), unused exports in `capture.ts` (`captureTabs`, `captureTabsFromWindow`), `datetime.ts`, `uuid.ts`, `session.ts`, and dead message handlers in `background.ts`.
- Delete stale docs/scripts: `docs/sessions/` (9,372 lines of transcripts), `docs/code-review-evaluation.md`, `scripts/create-beads-issues.sh`, `.beads/` entries in `.gitignore`. Update `AGENTS.md` to reference `tk`, `GLOSSARY.md`, and `docs/adr/`.
- Clean `package.json`: remove `idb`, `zustand`, `@tanstack/react-table`, `@tanstack/react-virtual`, `@wxt-dev/browser`, `build:firefox`, `dev:firefox`; add `"typecheck": "tsc --noEmit"`.
- Fix `tsconfig.json` (include `entrypoints/`, extend `.wxt/tsconfig.json` or include Chrome types), fix `src/test/setup.ts` (typed mocks, remove unused helpers), and clean `wxt.config.ts` (remove invalid `'windows'` and unused `'history'` permissions, add real extension icons in `public/icon/` or `icon/`, add `optional_host_permissions: ['http://localhost/*', 'http://127.0.0.1/*', 'https://*/*']`).

## Acceptance Criteria
- [ ] `npm run typecheck` exits 0 with 0 errors.
- [ ] `npm run test:run` passes.
- [ ] `npm run build` succeeds and `.output/chrome-mv3/` does NOT contain `popup.html`, includes extension icons, and has valid MV3 permissions.
- [ ] None of the deleted files/deps remain in the repo.


## Notes

**2026-12-02T15:32:08Z**

Verified 96800dc: npm run typecheck (0 errors), npm run test:run (12/12 passed), npm run build (no popup.html, icons 16/32/48/128 bundled, valid MV3 manifest permissions).
