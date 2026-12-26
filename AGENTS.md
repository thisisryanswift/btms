# AGENTS.md - AI Assistant Context for BTMS

> Instructions and context for AI coding assistants working on this project

---

## Domain Model & Architecture References

Before making changes, read:
- **`GLOSSARY.md`** — Authoritative domain terminology (`Session`, `Snapshot`, `Save & Close`, `Lazy Restore`, `Live State`, `AI Enrichment`, `Side Panel`, `Manager`).
- **`docs/adr/`** — Architectural Decision Records:
  - `docs/adr/0001-live-state-for-mv3-recovery.md` — Debounced `Live State` cache for MV3 crash and window-close recovery.
  - `docs/adr/0002-async-ai-enrichment-and-optional-local-endpoint.md` — Non-blocking post-save `AI Enrichment` with optional local OpenAI-compatible endpoint (`optional_host_permissions`).
  - `docs/adr/0003-chrome-storage-local-with-sync-ready-split.md` — `chrome.storage.local` split across `sessions`, `snapshots`, and `live_state`; settings in `chrome.storage.sync`.

---

## Essential Commands

```bash
# Start development server (opens Chrome with extension)
npm run dev

# Type-check with TypeScript
npm run typecheck

# Run unit tests
npm run test:run

# Run tests with UI
npm run test:ui

# Build, then smoke-test the extension in a real Chromium (e2e/, headless)
# First time: npx playwright install chromium
npm run test:e2e

# Build production extension (.output/chrome-mv3/)
npm run build
```

---

## Project Overview

**BTMS (Better Tab Management System)** is a Chrome Manifest V3 extension for intentionally saving and resuming browser contexts (`Sessions`), backed by an automatic recovery safety net (`Snapshots` and `Live State`).

### Tech Stack

| Component | Choice | Notes |
|-----------|--------|-------|
| **Extension Platform** | Chrome Manifest V3 | Also works on Chromium browsers (Edge, Brave, etc.) |
| **Build Tool** | WXT 0.20.13 | Config in `wxt.config.ts` |
| **UI Framework** | React 18 + TypeScript | Type-safe, strict mode |
| **Styling** | Tailwind CSS | Utility-first styling |
| **State Management** | TanStack Query | Async storage/query state |
| **Testing** | Vitest + Testing Library | Setup in `src/test/setup.ts` |
| **Primary AI** | Chrome Built-in AI (Gemini Nano) | Free, local, private |
| **Fallback AI** | Rule-based (`FallbackAIService`) | Always available |
| **Session Storage** | `chrome.storage.local` | Sync-ready split (`sessions`, `snapshots`, `live_state`) |
| **Settings Storage** | `chrome.storage.sync` | Cross-device sync |

### Browser Support
- Chrome (primary target, Built-in AI)
- Edge, Brave, Vivaldi, Opera, Arc (Chromium-based, fallback AI / local endpoint)
- Firefox is explicitly not supported.

---

## Project Structure

```
btms/                            # Project root (flat WXT structure)
├── entrypoints/                 # Extension entry points
│   ├── background.ts            # MV3 service worker
│   ├── options.open-in-tab/     # Full-tab Manager / Options UI
│   └── sidepanel/               # Side Panel UI
├── public/
│   └── icon/                    # Extension PNG icons (16, 32, 48, 128)
├── src/
│   ├── assets/
│   ├── components/              # React UI components
│   ├── hooks/                   # TanStack Query hooks
│   ├── lib/                     # Shared utilities (storage, constants, datetime, download, uuid)
│   ├── services/
│   │   ├── ai/                  # AIService, ChromeAIService, FallbackAIService
│   │   ├── sessions/            # capture.ts
│   │   ├── ImportExportService.ts
│   │   └── SettingsService.ts
│   ├── test/                    # Vitest setup (setup.ts)
│   ├── tests/                   # Test suites
│   └── types/                   # TypeScript definitions (session, settings, chrome-ai)
├── docs/
│   ├── adr/                     # Architectural Decision Records
│   ├── guides/                  # Chrome AI setup & usage guides
│   ├── planning/                # Planning docs
│   ├── research/                # Feature research & vision
│   └── testing/                 # Testing checklists
├── .tickets/                    # Task tracking (tk)
├── GLOSSARY.md                  # Domain language
├── wxt.config.ts
├── vitest.config.ts
├── tsconfig.json
└── package.json
```

### Critical Architecture Notes

1. **WXT dev command quirk**: Use `wxt .` instead of `wxt dev` in `package.json` scripts so WXT uses the project root.
2. **Storage**: Use `chrome.storage.local` for sessions/snapshots/live state (no IndexedDB) and `chrome.storage.sync` for settings. See `docs/adr/0003-chrome-storage-local-with-sync-ready-split.md`.
3. **Settings types are nested**:
   ```typescript
   settings.appearance.theme    // NOT settings.theme
   settings.ai.autoEnrich       // NOT settings.autoEnrich
   settings.snapshots.enabled   // NOT settings.snapshotsEnabled
   ```
4. **Chrome Built-in AI**: Use the `LanguageModel` global (not `ai.languageModel`), and specify `expectedInputLanguages` / `expectedOutputLanguages`.
5. **MV3 Permissions**: Keep `permissions` minimal (`tabs`, `storage`, `tabGroups`, `sidePanel`, `alarms`) and use `optional_host_permissions` for local/custom AI endpoints.

---

## Issue Tracking with `tk`

This project uses **`tk`** (`.tickets/` directory) for task and spec tracking.

```bash
# List open tickets and ready work
tk list
tk ready

# Inspect a ticket
tk show <id>
```

Specs and active tickets live in `.tickets/`. Do not create separate markdown TODO lists or re-introduce `.beads/`.
