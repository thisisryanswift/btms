---
id: btm-oezu
status: closed
deps: [btm-udss]
links: []
created: 2026-12-02T15:20:08Z
type: task
priority: 1
assignee: Ryan Swift
parent: btm-sakb
tags: [ai]
---
# Refactor AI Enrichment: async post-save, Chrome AI lifecycle fix, Local OpenAI-compatible provider & tightened fallback

## Goal
Make AI Enrichment non-blocking, reliable, and support both Chrome Built-in AI (default) and local OpenAI-compatible inference endpoints (Ollama, llama.cpp, LM Studio) with a clean fallback (ADR-0002).

## Scope
- `ChromeAIService.ts`:
  - Fix stateful session context bleed/quota overflow: do not accumulate unbounded multi-turn history on one `LanguageModelSession` (clone from a base session or create/destroy per request).
  - Wire cache into `generateSessionName()` as well as summary/tags; add concurrency guard to `initialize()`; tighten response cleaning (strip markdown/preambles, reject empty output).
- New `OpenAICompatibleAIService.ts`:
  - Calls `{baseUrl}/v1/chat/completions` (normalized) with configurable `model` and optional `Authorization: Bearer {apiKey}`.
  - Requests/checks `chrome.permissions` (`optional_host_permissions`) for the configured origin before calling.
  - Exposes `testConnection()` for Settings UI verification.
- `FallbackAIService.ts`:
  - Fix `searchDomains` matching (`www.google.com`), subdomain extraction (`docs.github.com` -> `github`), use word-boundary regex for keyword matching (no `'mit'` in `'commit'`), remove time-of-day tag pollution (`work`/`evening`/`late-night`).
- `AIService.ts`:
  - Respect `settings.ai.provider` (`chrome` | `local` | `fallback`) with automatic fallback to rule-based heuristics on error/unavailability.
  - Fix `getAIStatus()` so it doesn't falsely claim Chrome AI is ready before initialization.
  - Deduplicate repeated boilerplate across name/summary/tags generation; add a single `enrichSession(tabs)` returning `{ name, summary, tags }`.
  - Wire non-blocking post-save enrichment: Session saves immediately with fallback name, then updates `name`/`summary`/`tags` in storage once AI resolves (with per-session loading state).
- Unit tests for `AIService`, `OpenAICompatibleAIService` (mocked `fetch`), and `FallbackAIService`.

## Acceptance Criteria
- [ ] Saving a Session completes immediately without waiting for an LLM call.
- [ ] `ChromeAIService` never accumulates multi-turn context across unrelated prompts and caches naming results.
- [ ] Local OpenAI-compatible provider works against standard `/v1/chat/completions` responses and handles missing host permissions / network errors cleanly.
- [ ] `FallbackAIService` passes unit tests for domain extraction, word-boundary matching, and deterministic tags.
- [ ] `npm run typecheck` and `npm run test:run` pass.


## Notes

**2026-12-02T15:56:26Z**

Verified 9e20651: npm run typecheck (0 errors), npm run test:run (12 files, 93/93 passed), npm run build (clean MV3 build).
