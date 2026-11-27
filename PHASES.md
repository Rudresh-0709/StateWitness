# PHASES: StateWitness

Update the status column as you go. Only the current phase is worked on. Type **new phase** to advance.

| # | Phase | Status |
|---|---|---|
| 1 | Scaffold and target app | DONE |
| 2 | Flagsmith plumbing and Day 1 verification | DONE |
| 3 | Playwright tests, runner and receipts | DONE |
| 4 | Agent test selection and analysis engine | DONE |
| 5 | Dashboard, timeline and approval gate | DONE |
| 6 | Polish, README and ship | DONE |

Note: the dashboard (Phase 5) can be built early in AI Studio with mock data using `PROMPTS.md` section 3. Wire it to the real server in Phase 5.

---
## Phase 1: Scaffold and target app (~Hours 0-6)
**Goal:** monorepo runs; target app reads real Flagsmith flags per identity.
**Tasks (parallelizable):**
- A. Root: npm workspaces, `shared/types.ts`, `.env.example`, `.gitignore` (with `.env`), root `npm run dev` via `concurrently`.
- B. `target-app/`: Dashboard, Checkout, Export pages; flags `new_checkout`, `pro_export`, `promo_banner`; `?identity=` calls `flagsmith.identify()`; exposes `window.__flags`; `data-testid` everywhere. Flag-dependent behavior must be deterministic.
- C. `server/`: Express with `/health`. `dashboard/`: empty Vite app.
- D. Manual setup notes in `docs/flagsmith-setup.md`: project, staging environment, 3 flags, identities `free_tier_user` and `beta_user`, segment `beta_user`.
**Exit checks:** `npm run dev` starts all three; `/health` returns 200; loading `?identity=beta_user` and `?identity=free_tier_user` shows different flag states from real Flagsmith.

## Phase 2: Flagsmith plumbing and Day 1 verification (~Hours 6-14)
**Goal:** server can snapshot, diff, evaluate and (not yet exposed) write.
**Tasks:**
- A. Research subagent: read Flagsmith docs and MCP docs. Write verified findings and links to `docs/flagsmith-notes.md`, marking UNVERIFIED items. Cover: list features/states, identity evaluation, change events (webhook/audit log), versioning mode, write and readback.
- B. `server/src/flagsmith.ts`: `snapshot()`, `evaluateIdentity()`, `detectVersioningMode()`, `applyChange()` (not exposed), `readBack()`.
- C. `server/src/watcher.ts`: polling every `POLL_INTERVAL_SECONDS`, snapshot diff to `FlagChange`, persisted.
- D. Vitest tests with mocked HTTP for diffing and change classification.
**Exit checks:** editing a flag in the Flagsmith dashboard produces a `FlagChange` within 45 s; `evaluateIdentity` returns different states for the two identities; versioning mode detected and logged; `docs/flagsmith-notes.md` lists which operations use MCP, CLI or API.
**Fallback:** if identity evaluation or change detection is not workable, stop and report before continuing.

## Phase 3: Playwright tests, runner and receipts (~Hours 14-24)
**Goal:** manual run of a test for an identity produces a receipt with state evidence.
**Tasks:**
- A. 5-6 Playwright tests in `tests/` with `tests/manifest.json` (tags and identities). At least one flag has no dependent tests.
- B. `server/src/runner.ts`: run a test for an identity, capture screenshot, errors, `window.__flags`, and server-side evaluation; set `stateMismatch`.
- C. SQLite/JSON store for receipts. `POST /api/runs` (manual) and `GET /api/receipts`.
- D. Timeouts, retries, and a per-run limit so a stuck browser cannot hang the server.
**Exit checks:** manual run returns a receipt with both flag states; a run under 30 s; changing a flag in Flagsmith then re-running shows the different state in the receipt; mismatch detection tested.

## Phase 4: Agent test selection and analysis engine (~Hours 24-34)
**Goal:** changes trigger automatic, reasoned test runs and computed insights.
**Tasks:**
- A. `server/src/selector.ts`: Gemini returns `Selection` JSON validated by zod; deterministic tag-match fallback; supports "run nothing" with reason.
- B. Wire watcher to selector to runner so a flag change triggers runs automatically.
- C. `server/src/analysis.ts`: pass rate before/after, first failure after change, flaky detection with nearest change, confidence label. Vitest tests with fixed fixtures.
- D. `server/src/explain.ts`: Gemini explanation from computed `Insight` only; rule-based fallback.
- E. Seeding script (clearly `simulated: true`) to create history for charts, plus a real-run path.
**Exit checks:** changing `new_checkout` triggers selected tests within 45 s with reasons; changing `promo_banner` selects nothing with a reason; analysis tests pass; killing the Gemini key falls back gracefully.

## Phase 5: Dashboard, timeline and approval gate (~Hours 34-44)
**Goal:** the full demo loop in the UI.
**Tasks (parallelizable):**
- A. Timeline hero chart (flag-change markers plus run points, tooltip with receipt, SIMULATED labels).
- B. Change detail view showing the agent's selection and reasoning; insight panel with confidence and counts.
- C. Revert proposal: `GET /api/changes/:id/revert-proposal` returns the exact request. Approval modal displays it.
- D. `POST /api/changes/:id/revert` requires `confirmed: true` and `expectedCurrentValue`; stale guard; readback; automatic verification re-run.
**Exit checks:** end-to-end: change flag, runs happen, timeline shows failure, approve revert, flag reverts in Flagsmith, verification run passes. Apply without confirmation is rejected (test). Apply with a changed current value is refused (test).

## Phase 6: Polish, README and ship (~Hours 44-55)
**Goal:** submission-ready.
**Tasks:**
- A. UI polish, loading and error states, favicon, title.
- B. README: problem, architecture diagram, explicit list of Flagsmith operations (MCP/CLI/API), setup, screenshots, confidence heuristic, honesty notes (demo app, simulated data), limitations.
- C. Fresh-clone test following the README.
- D. LICENSE, public repo, no secrets committed, `docs/demo-script.md` (pain 20 s, loop 90 s, Flagsmith usage 30 s, honest limits 20 s). Star the Flagsmith repo.
**Exit checks:** fresh clone works from the README; secret scan clean; demo script written; submission made before 8:00 PM IST Nov 29.

## Scope cuts if behind (in order)
1. Replace Gemini explanation with rule-based text.
2. Drop the flaky-test detection.
3. Drop the receipts screenshots gallery.
Never cut: change detection, visible test selection, timeline, approval with exact diff, stale guard, readback verification.
