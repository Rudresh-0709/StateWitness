# StateWitness

**An agent that watches a Flagsmith staging environment, automatically re-tests your app per identity every time a flag changes, explains which change likely broke which test, and reverts a flag only after a human approves the exact change.**

Built for the **Toggle Wars** hackathon (Flagsmith x WeMakeDevs — Track 02: AI Agents & Feature Flags).

---

## The Problem

In shared staging environments, feature flags change constantly — toggles, values, rollout percentages, and segment rules. When a Playwright test fails:

- Nobody knows **which** of several recent flag changes broke it.
- Nobody can prove **which flag state the browser actually received** vs. what Flagsmith evaluated server-side.
- Flaky tests pass and fail without being correlated to nearby flag edits.
- Blindly auto-reverting flags from an AI agent is unsafe — teams need an explicit human approval gate with stale-change protection.

StateWitness closes that loop end-to-end with Flagsmith at the center of every step.

---

## Architecture & Core Loop

```
                  ┌──────────────────────────────────────┐
                  │         Flagsmith Cloud (Staging)    │
                  │  Management API (v1/v2) + Edge API   │
                  └──────┬──────────────────────▲────────┘
                         │ 1. Poll & diff (30s) │ 8. Human-approved write
                         │ 3b. Evaluate identity│    (stale guard + readback)
                         ▼                      │
┌───────────────────────────────────────────────┴─────────────────────────────┐
│                    server/ (Express + TypeScript, :4000)                    │
│                                                                             │
│  watcher.ts ──► selector.ts (Gemini + deterministic tag-match fallback)     │
│                      │ 2. Pick targeted tests & identities (or zero runs)   │
│                      ▼                                                      │
│                 runner.ts (Headless Chromium Playwright + stateMismatch)    │
│                      │ 3a. Open target-app/?identity=<id>                   │
│                      ▼                                                      │
│                 receipts.ts ──► analysis.ts (code-computed stats)           │
│                                      │ 5. Pass rates, flaky, confidence     │
│                                      ▼                                      │
│                                 explain.ts (Gemini hedged text / fallback)  │
│                                      │                                      │
│                                 revert.ts (Proposal + 409 stale guard)      │
└──────────────┬──────────────────────────────────────────────┬───────────────┘
               │                                              │
               ▼                                              ▼
┌──────────────────────────────┐               ┌──────────────────────────────┐
│   target-app/ (PulseDesk)    │               │  dashboard/ (Ops Console)    │
│  Vite + React + Flagsmith    │               │  React + Tailwind + Recharts │
│  JS SDK + window.__flags     │               │  Timeline Hero, Selection,   │
│  Port 5174 (gateway `/`)     │               │  Insight & Approval Modal    │
└──────────────────────────────┘               │  Port 5173 (`/dashboard/`)   │
                                               └──────────────────────────────┘
```

### Monorepo Layout

| Workspace / Directory | Responsibility | Port |
|---|---|---|
| `target-app/` | **PulseDesk** demo SaaS app under test (Dashboard, Checkout, Export pages). Uses `flagsmith` JS SDK, calls `flagsmith.identify()` from `?identity=`, and exposes `window.__flags`. | `5174` (proxied at `/`) |
| `server/` | Express API, Flagsmith watcher, Gemini test selector, Playwright runner, receipt store, code-computed analysis engine, hedged explainer, and human-gated revert service. | `4000` (proxied at `/api/*`, `/health`) |
| `dashboard/` | StateWitness Operations Console with the Recharts Timeline hero chart, agent selection reasoning, computed impact panel, receipts/screenshots gallery, and Revert Approval Modal. | `5173` (proxied at `/dashboard/`) |
| `shared/` | Shared TypeScript contracts and Zod schemas (`shared/types.ts`). | — |
| `tests/` | 6 tagged Playwright tests + `tests/manifest.json` (`promo_banner` intentionally has 0 dependent tests). | — |
| `docs/` | `flagsmith-setup.md`, `flagsmith-notes.md` (verified API notes), `demo-script.md`, and `screenshots/`. | — |

---

## Flagsmith Integration (MCP vs. CLI vs. REST API)

Every core capability depends directly on Flagsmith. Remove Flagsmith and StateWitness stops working. Full endpoint verification notes (including items explicitly marked `UNVERIFIED`) live in [`docs/flagsmith-notes.md`](docs/flagsmith-notes.md).

| Operation | Method Used | Exact Mechanism |
|---|---|---|
| List features & environment states (`snapshot`) | **REST API** (Management API) | `GET /api/v1/projects/{project_id}/features/` + `GET /api/v1/environments/{env_api_key}/featurestates/` (with Edge read-only fallback if Admin auth is unavailable) |
| Per-identity server-side evaluation (`evaluateIdentity`) | **REST API** (Edge Identities API) | `GET https://edge.api.flagsmith.com/api/v1/identities/?identifier={id}&transient=false` with `X-Environment-Key` (CLI `flagsmith evaluate --identity <id>` documented as verified alternative) |
| Client-side identity evaluation (`target-app`) | **Flagsmith JS SDK** | Real `flagsmith.init()` + `flagsmith.identify(<identity>)` driven by `?identity=free_tier_user` or `?identity=beta_user`, mirrored to `window.__flags` |
| Change detection (`watcher`) | **REST API Polling** (30s snapshot diff) | Polls every `POLL_INTERVAL_SECONDS` (default 30 s) and diffs consecutive snapshots into `FlagChange` events (`toggle`, `value`, `rollout`, `rule`, `unknown`) |
| Environment versioning mode detection | **REST API** (Management API) | `GET /api/v1/environments/{env_api_key}/` inspecting `use_v2_feature_versioning` and `minimum_change_request_approvals` |
| Human-approved revert write (`applyChange`) | **REST API** (v1 `PUT` or v2 `PATCH`) | v1: `PUT /api/v1/environments/{env}/featurestates/{id}/`; v2: `PATCH /api/__future__/environments/{env}/features/{feature_id}/`. Refuses writes with HTTP `409` if Change Requests are required or if the live flag value changed since proposal load |
| Post-write readback (`readBack`) | **REST API** (Management API) | Re-reads live state via `snapshot()` immediately after every write, followed by automatic verification Playwright runs |
| Flagsmith MCP Server (`https://mcp.flagsmith.com`) | **Documented / Not hardcoded** | Hosted Streamable HTTP endpoint and `Authorization: Api-Key` header verified; individual MCP JSON-RPC tool names are marked **`UNVERIFIED`** in `docs/flagsmith-notes.md` because they require a live MCP `tools/list` handshake, so StateWitness uses the verified REST APIs directly |

---

## Screenshots

### 1. Operations Console — Timeline Hero, Agent Selection & Computed Impact
![StateWitness Operations Console showing flag-change markers, pass/fail run points by identity, agent selection reasoning, and computed impact](docs/screenshots/dashboard-timeline.png)

### 2. Human-Gated Revert Approval Modal (Exact Request Preview)
![StateWitness Revert Approval Modal showing current live value, revert-to value, and redacted exact Flagsmith API request](docs/screenshots/approval-modal.png)

### 3. PulseDesk Target App (`?identity=beta_user`)
![PulseDesk target app evaluated via Flagsmith SDK for beta_user with observed window.__flags](docs/screenshots/target-app-pulsedesk.png)

---

## Quick Start

### Prerequisites
- Node.js 20+ and npm
- A Flagsmith Cloud project with a dedicated **Staging** environment (step-by-step guide in [`docs/flagsmith-setup.md`](docs/flagsmith-setup.md))
- Optional: a Gemini API key (`GEMINI_API_KEY`). If omitted or unavailable, StateWitness transparently falls back to deterministic tag-matching for test selection and rule-based hedged text for explanations.

### 1. Clone and Install

```bash
git clone <your-repo-url> statewitness
cd statewitness
npm install   # or: bun install (uses included bun.lock)
npx playwright install chromium
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` (`.env` is gitignored — never commit secrets):

```bash
cp .env.example .env
```

Fill in `.env`:

```env
VITE_FLAGSMITH_ENV_KEY=       # Client-side Environment Key (only key exposed to target-app)
FLAGSMITH_ENV_KEY=            # Same staging Environment Key (used server-side for Edge evaluation)
FLAGSMITH_API_KEY=            # Flagsmith Organisation Master API Key (server-side only)
FLAGSMITH_PROJECT_ID=         # Numeric Flagsmith project ID
FLAGSMITH_ENVIRONMENT_ID=     # Staging environment API key or numeric ID
GEMINI_API_KEY=               # Gemini API key (server-side only, optional fallback exists)
TARGET_APP_URL=http://localhost:5174
SERVER_PORT=4000
POLL_INTERVAL_SECONDS=30
VITE_SERVER_URL=http://localhost:4000
```

Configure the 3 flags (`new_checkout`, `pro_export`, `promo_banner`), 2 identities (`free_tier_user`, `beta_user`), and `beta_user` segment override following [`docs/flagsmith-setup.md`](docs/flagsmith-setup.md).

### 3. Run Everything Together

```bash
npm run dev
```

This launches the monorepo gateway on **`http://localhost:3000`** plus all three workspaces:
- **Operations Console (Dashboard):** `http://localhost:3000/dashboard/` (or directly `http://localhost:5173/dashboard/`)
- **Target App (PulseDesk):** `http://localhost:3000/?identity=beta_user` or `http://localhost:3000/?identity=free_tier_user` (or directly `http://localhost:5174`)
- **Server Health & API:** `http://localhost:3000/health` (or directly `http://localhost:4000/health`)

### 4. Optional: Seed Simulated Timeline History & Run Unit Tests

```bash
# Populate clearly labeled SIMULATED demo history (trigger="seed", simulated=true)
npm run seed

# Remove simulated seed history (preserves real runs)
npm run seed:clear

# Run the full Vitest test suite (flagsmith diffing, runner guardrails, selector, analysis, revert safety)
npm test

# Type-check all 4 TypeScript workspaces and verify production builds
npm run lint
npm run build
```

---

## Confidence Heuristic & Data Integrity

All statistics in `server/src/analysis.ts` are computed **deterministically in code** — never hallucinated by an LLM:

- **Confidence label (`SPEC.md` §8 heuristic):**
  - `low`: `runsAfter < 5`
  - `medium`: `5 <= runsAfter <= 14` (or `>= 15` with mixed/inconsistent outcomes)
  - `high`: `runsAfter >= 15` **and** the pass-rate shift is consistent across runs after the change
  - *Note: This is a transparent run-count heuristic, not a formal statistical significance test.*
- **Strict Real vs. Simulated Cohort Separation:** Seeded changes (`chg_sim_*`) and seeded receipts (`simulated: true, trigger: "seed"`) are analyzed in a separate cohort from real runs and are never mixed silently into real pass rates.
- **Safety Invariants:**
  - The dashboard enforces explicit human approval (via the Approval Modal's confirmation checkbox and click), and the API (`POST /api/changes/:id/revert`) requires the `confirmed: true` confirmation field and `expectedCurrentValue` (rejecting requests missing them with HTTP `400`).
  - Immediately before writing, the server re-reads the live Flagsmith value; if it differs from `expectedCurrentValue`, the write is refused with HTTP `409 Conflict` (`STALE_CHANGE`).
  - Simulated changes are permanently blocked from mutating live Flagsmith (HTTP `400`).
  - Every confirmed write is followed by mandatory Flagsmith readback and automatic Playwright verification re-runs.

---

## Honesty Notes

1. **Demo Target App (`PulseDesk`):** `target-app/` is our own demo SaaS application built specifically to test Flagsmith state transitions. Its flag-dependent failure (where enabling `new_checkout` triggers a deterministic checkout failure for `beta_user`) is intentional demo-app behavior — **not** a bug discovered in a third-party production system.
2. **Simulated Data Labeling:** Any seeded history created via `npm run seed` sets `simulated: true` and `trigger: "seed"`, renders with prominent **`SIMULATED`** labels and dashed point outlines in the dashboard, and can be hidden at any time with the **Real Only** filter.
3. **Automated Tests ≠ User Traffic:** Every pass/fail metric and receipt represents automated Playwright browser runs against staging, never real end-user traffic or analytics.
4. **AI Role & Hedging:** Gemini is used strictly to select targeted tests from `tests/manifest.json` (validated via Zod against known manifest IDs) and to turn already-computed numbers into plain-English explanations that describe causes as *"likely"*, never certain.

---

## Limitations & Non-Goals

- **Single environment scope:** Monitors one dedicated Flagsmith staging environment with 3 flags (`new_checkout`, `pro_export`, `promo_banner`) and 2 identities (`free_tier_user`, `beta_user`).
- **Polling latency:** Snapshot polling detects flag edits within `POLL_INTERVAL_SECONDS` (default 30 s) rather than sub-second push webhooks.
- **Change Requests environments:** If Flagsmith Change Requests (`minimum_change_request_approvals`) are enforced on the environment, direct revert writes are intentionally refused with an explicit message rather than bypassed.
- **Explicit non-goals (`SPEC.md` §13):** No user authentication/RBAC, no real A/B experimentation or user analytics, no multi-flag combinatorial matrix testing, no CI/CD integration, and **never** auto-applying Flagsmith changes without a human confirmation click.

---

## License

MIT — see [`LICENSE`](LICENSE).
