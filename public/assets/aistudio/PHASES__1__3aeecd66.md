# PHASES: FlagGuard QA

Update the status column as you go. Only the current phase is worked on. Type **new phase** to advance.

| # | Phase | Status |
|---|---|---|
| 1 | Scaffold and demo app | TODO |
| 2 | Flagsmith discovery | TODO |
| 3 | Playwright runner | TODO |
| 4 | Dashboard and approval gate | TODO |
| 5 | AI summary and reliability | TODO |
| 6 | Polish, README and ship | TODO |

---
## Phase 1: Scaffold and demo app (~Hours 0-6)
**Goal:** monorepo runs; demo app has a checkout with flags and one planted bug.
**Tasks (parallelizable with subagents):**
- A. Root: npm workspaces, `shared/types.ts`, `.env.example`, root `npm run dev` using `concurrently`.
- B. `demo-app/`: Vite + React Cart and Checkout pages, Flagsmith JS SDK, flags `new_checkout` and `promo_banner`, `data-testid` on every interactive element.
- C. Plant the bug: with `new_checkout` ON, applying a coupon throws a TypeError.
- D. Empty `runner/` Express server with `/health`; empty `dashboard/` Vite app.
**Exit checks:** `npm run dev` starts all three; demo app loads; bug reproduces manually with the flag ON and not with OFF; `/health` returns 200.

## Phase 2: Flagsmith discovery (~Hours 6-12)
**Goal:** runner lists real flags and states from Flagsmith.
**Tasks:**
- A. Research subagent: read Flagsmith docs; confirm endpoints/MCP tools for list features, feature states, update state. Write findings to `docs/flagsmith-notes.md`.
- B. `runner/src/flagsmith.ts`: `listFlags()`, `getFlagState()`, `disableFlag()` (not exposed yet).
- C. `GET /api/flags` returns normalized flags.
- D. Vitest tests with mocked HTTP.
**Exit checks:** `GET /api/flags` returns `new_checkout` and `promo_banner` from the real Flagsmith project; tests pass.

## Phase 3: Playwright runner (~Hours 12-20)
**Goal:** one command runs QA on a flag in both states and finds the bug.
**Tasks:**
- A. State forcing via `page.route()` rewriting the Flagsmith flags response for the target flag.
- B. Scripted checks: load, add to cart, apply coupon, pay.
- C. Capture per-step screenshots, console errors, failed assertions to `runner/artifacts/<runId>/`.
- D. `POST /api/runs` (start), `GET /api/runs/:id`, JSON history file.
**Exit checks:** run on `new_checkout` returns a failure in the ON state at the coupon step with a screenshot; run on `promo_banner` passes both states; each run under 60 s.

## Phase 4: Dashboard and approval gate (~Hours 20-30)
**Goal:** full human-in-the-loop UI.
**Tasks (parallelizable):**
- A. Flags list page with Run QA button and live run status polling.
- B. Run detail page: side-by-side screenshots (off vs on), step table, console errors.
- C. Action bar: **Approve rollout** and **Disable flag** with a confirmation modal.
- D. Runner `POST /api/flags/:name/disable` requiring `confirmed: true`; calls Flagsmith.
**Exit checks:** end-to-end loop works: Run QA, see failure, confirm Disable, flag shows disabled in Flagsmith dashboard. Disable without confirmation is rejected (test).

## Phase 5: AI summary and reliability (~Hours 30-38)
**Goal:** Gemini summary and verdict; demo never hangs.
**Tasks:**
- A. `runner/src/ai.ts`: send structured results to Gemini (prompt in `PROMPTS.md` section 5), parse JSON verdict with zod, fall back to rule-based text on any error.
- B. Timeouts, retries, clear error states, run cancellation.
- C. Second scenario: `promo_banner` returns SAFE.
**Exit checks:** summary appears on each run; AI failure falls back gracefully (test by unsetting the key); 5 consecutive runs without a hang.

## Phase 6: Polish, README and ship (~Hours 38-55)
**Goal:** submission-ready.
**Tasks:**
- A. UI polish: spacing, loading states, history page, favicon, title.
- B. README: problem, architecture diagram, **explicit Flagsmith usage**, setup, screenshots, limitations.
- C. Fresh-clone test: clone, follow README, confirm it works.
- D. License, public repo, `.env` not committed, demo script file `docs/demo-script.md` (problem 20 s, build 30 s, live demo 90 s, Flagsmith 30 s).
**Exit checks:** fresh clone works from the README; repo is clean of secrets; demo script written.
