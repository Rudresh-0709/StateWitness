# SPEC: StateWitness

Hackathon: Toggle Wars (Flagsmith x WeMakeDevs). Track 02: AI Agents & Feature Flags.
Deadline: Nov 29, 8:00 PM IST. Solo builder, ~55 working hours.

## 0. Scope limits (the coding agent must not expand these)
- 1 target app, 3 flags, 2 test identities, 1 approved action (revert a flag change).
- 1 environment (a dedicated staging environment).
- 5-6 Playwright tests total, each tagged.
- 1 hero chart (timeline). No chat UI as the main screen.
- No auth, no multi-user, no CI integration, no deployment config.

## 1. One-liner
An agent that watches a Flagsmith environment, automatically re-tests your app every time a flag changes, explains which change broke which test, and reverts the flag only after a human approves the exact change.

## 2. Problem
In shared staging environments, flags change constantly (rule edits, rollout percentage, values). A test fails and nobody can tell which of several flag changes caused it, or which flag state the test actually ran under. Flaky tests stay unexplained.

## 3. Users
QA and frontend engineers on teams using Flagsmith.

## 4. Judging criteria and our answer
| Criterion | Answer |
|---|---|
| Use of Flagsmith | Change detection, per-identity flag evaluation (real `identify()` + server-side read), and the revert write all go through Flagsmith. Remove Flagsmith and the product stops working. |
| Impact | Answers "which flag change broke the build?" automatically |
| Creativity | Agent chooses which tests and identities to run per change (visible reasoning), plus a flag-change vs test-result timeline |
| Demo video | Change flag, tests run on their own, timeline shows failure, approve exact revert, re-test passes |

## 5. Architecture (monorepo)
```
statewitness/
  target-app/   Vite + React app under test (Flagsmith JS SDK), port 5174
  server/       Node + TS + Express: watcher, selector (agent), runner (Playwright), analysis, API, port 4000
  dashboard/    React + Vite + Tailwind + Recharts, port 5173  <- built in AI Studio
  shared/       Shared TS types
  tests/        Playwright tests with tag manifest (tests/manifest.json)
  docs/         flagsmith-notes.md (verified API notes), demo-script.md
  AGENTS.md SPEC.md PHASES.md PROMPTS.md skills/
```

### Core loop
1. **Watch.** `server/watcher` snapshots the Flagsmith environment every 30 s (webhook/audit-log optional, verify on Day 1) and diffs snapshots into `FlagChange` events.
2. **Select (agent).** For each change, Gemini receives the changed flag, change kind, before/after, and `tests/manifest.json`. It returns which tests and identities to run, with a reason for each, and may return "run nothing" with a reason. Deterministic tag-matching is the fallback if Gemini fails.
3. **Run.** Playwright opens `target-app?identity=<id>`. The app calls `flagsmith.identify(<id>)`, so Flagsmith evaluates that identity for real. The app exposes the flag state it received on `window.__flags`. The runner also reads the server-side evaluation for the same identity from Flagsmith and flags any `stateMismatch`.
4. **Receipt.** Every run saves a `Receipt`: identity, server-side flag state, observed flag state, test result, errors, screenshot, trigger, duration.
5. **Analyze (code).** `server/analysis` computes: pass rate before vs after each change, first failure after a change, flaky tests (pass/fail flips) with nearest change, and a confidence label from run counts. All numbers are computed in code.
6. **Explain (AI).** Gemini turns the computed insight into plain English. It may only use the provided numbers and must call causes "likely".
7. **Propose revert.** The dashboard shows the exact request that would be sent (method, target, current value, revert-to value). The user clicks Approve.
8. **Apply safely.** Server re-reads the current value. If it differs from `expectedCurrentValue`, refuse (stale). Else apply, read back, and re-run the relevant tests to verify.

## 6. Tech stack (use exactly this)
| Layer | Choice |
|---|---|
| Language | TypeScript everywhere |
| Dashboard | React 18, Vite, Tailwind CSS, Recharts, lucide-react |
| Server | Node 20, Express, zod, better-sqlite3 (or JSON file) |
| Browser tests | Playwright (Chromium) |
| Target app | Vite + React, `flagsmith` JS SDK |
| AI | Gemini API (`@google/genai`), model `gemini-2.5-flash` or newer (check availability) |
| Flagsmith | Flagsmith Cloud, REST Management API, CLI; MCP server (https://mcp.flagsmith.com) where it works |
| Tests | Vitest for analysis and selector logic |

## 7. Flagsmith integration (verify EVERY item in the docs on Day 1; do not invent endpoints or MCP tool names)
| Need | Preferred | Fallback |
|---|---|---|
| List flags and states | MCP/CLI | REST Management API |
| Evaluate flags for an identity (server-side) | CLI `flagsmith evaluate --identity` | Edge/Identities API with environment key |
| Detect flag changes | Webhook or audit log | 30 s polling and snapshot diff |
| Apply revert | MCP/CLI/API (depends on versioning mode) | REST API |
| Read back after write | Same as list | REST API |
- Environment versioning mode decides which write call works. Detect it and refuse unsupported edits with a clear message.
- Management/API key and Gemini key stay server-side only.
- The README must list each Flagsmith operation and whether it used MCP, CLI or API.

## 8. Data types (`shared/types.ts`)
```ts
type FlagValue = { enabled: boolean; value?: string | null; rolloutPct?: number | null };
type FlagSnapshot = { takenAt: string; flags: Record<string, FlagValue> };
type FlagChange = { id: string; detectedAt: string; flagName: string;
  kind: "toggle" | "value" | "rollout" | "rule" | "unknown";
  before: FlagValue; after: FlagValue; source: "poll" | "webhook" | "audit" };
type TestCase = { id: string; file: string; tags: string[]; identities: string[] };
type Selection = { changeId: string;
  selected: { testId: string; identity: string; reason: string }[];
  skipped: { testId: string; reason: string }[];
  noRunReason?: string; usedFallback: boolean };
type Receipt = { id: string; changeId?: string; startedAt: string; identity: string; testId: string;
  flagStateServer: Record<string, FlagValue>; flagStateObserved: Record<string, FlagValue>;
  stateMismatch: boolean; passed: boolean; errors: string[]; screenshot?: string;
  durationMs: number; trigger: "change" | "manual" | "seed"; simulated: boolean };
type Insight = { changeId: string; flagName: string; runsBefore: number; runsAfter: number;
  passRateBefore: number | null; passRateAfter: number | null;
  firstFailureAfterChange?: string; flakyTests: string[];
  confidence: "low" | "medium" | "high"; explanation?: string };
type RevertProposal = { changeId: string; flagName: string; method: "MCP" | "CLI" | "API";
  request: unknown; expectedCurrentValue: FlagValue; revertTo: FlagValue };
```
Confidence heuristic (document it in the README): low if runsAfter < 5, medium if 5-14, high if >= 15 and the pass-rate change is consistent. This is a heuristic, not a statistical test.

## 9. Environment variables (`.env.example`)
```
VITE_FLAGSMITH_ENV_KEY=       # client-side key (target-app only)
FLAGSMITH_ENV_KEY=            # server-side use of the same environment key
FLAGSMITH_API_KEY=            # management API key, server only
FLAGSMITH_PROJECT_ID=
FLAGSMITH_ENVIRONMENT_ID=
GEMINI_API_KEY=               # server only
TARGET_APP_URL=http://localhost:5174
SERVER_PORT=4000
POLL_INTERVAL_SECONDS=30
VITE_SERVER_URL=http://localhost:4000
```

## 10. Target app (the thing under test)
A small SaaS-style app: Dashboard, Checkout, Export pages.
Flags: `new_checkout` (boolean), `pro_export` (boolean, targeted at segment `beta_user`), `promo_banner` (boolean).
Identities: `free_tier_user`, `beta_user` (set up in Flagsmith with traits/segments).
The app must read flags only through the Flagsmith SDK, expose `window.__flags`, use `data-testid` on every interactive element, and support `?identity=` to call `identify()`.
Honesty note: this is a demo app we own. The README and video must say that flag-dependent behavior (for example a checkout path that fails for `beta_user` when `new_checkout` is on) is part of the demo app. Do not call it a bug found in the wild.

## 11. Tests (`tests/manifest.json`)
5-6 Playwright tests, each with tags such as `checkout`, `paid-only`, `export`, `banner`, `smoke`, and the identities they apply to. At least one flag (for example `promo_banner`) should have no tests that depend on it, so the agent can legitimately decide to run nothing.

## 12. Dashboard screens
1. **Timeline (hero):** x = time, markers = flag changes (labeled), points = test runs (green pass / red fail, shape by identity). Hover shows the receipt. Runs with `simulated: true` carry a clear SIMULATED label.
2. **Change detail:** the agent's selection (chosen tests and identities with reasons, skipped tests with reasons, or "run nothing" with reason).
3. **Insight panel:** computed numbers and the AI explanation, with the confidence label and run counts.
4. **Approval modal:** shows the exact request, current value, revert-to value. Buttons: Approve & Apply, Cancel.
5. **Receipts list** with screenshots.
Design: operations-console look, dark-friendly. The timeline is the hero visual.

## 13. Non-goals
Real A/B experiments, user analytics, multi-flag combination testing, auto-applying changes without a click, CI integration.

## 14. Success criteria
- `npm run dev` at root starts everything.
- Changing a flag in the Flagsmith dashboard triggers an automatic run within about 45 s.
- The selector shows reasons, and at least one change legitimately selects no tests.
- The timeline shows runs against flag-change markers with correct pass/fail.
- Approving a revert applies the exact displayed change, is refused if the value changed meanwhile, and the verification re-run passes.
- README, public repo and a 2-3 minute demo video ready before 8:00 PM IST Nov 29.
