# StateWitness — 2m 40s Demo Script

Target total length: **2 minutes 40 seconds** (strictly within the 2–3 minute hackathon limit).

---

## Pre-Recording Setup Checklist

1. **Flagsmith Cloud (`Staging`)**: Confirm the 3 flags (`new_checkout = OFF`, `pro_export = OFF` default with `beta_user` segment override `ON`, `promo_banner = OFF`) and 2 identities (`free_tier_user`, `beta_user`) are configured per `docs/flagsmith-setup.md`.
2. **Start StateWitness**: Run `npm run dev` from the repo root.
3. **Prepare 3 browser tabs** (1440×900, dark mode clean):
   - Tab 1: **Flagsmith Cloud** Staging Features page (`new_checkout`, `pro_export`, `promo_banner` visible).
   - Tab 2: **StateWitness Operations Console** (`http://localhost:3000/dashboard/`).
   - Tab 3: **PulseDesk Target App** (`http://localhost:3000/?identity=beta_user`).
4. **Optional baseline**: Run `npm run seed` if you want historical pass/fail context visible on the timeline (make sure to point out the `SIMULATED` banner honestly, or switch to **Real Only** when showing live Flagsmith runs).
5. **Secrets check**: Ensure no `.env` file or API key is visible on screen during recording.

---

## Timed Script

### Segment 1 — The Pain (0:00 – 0:20 | 20 seconds)
**On screen:** Tab 1 (Flagsmith Staging flags list) -> quick cut to a failing CI/Playwright output or Tab 2 (Timeline).

> **Voiceover:**
> "In shared staging environments, feature flags change all day — toggles, values, and segment overrides. When a Playwright test suddenly fails, nobody knows *which* flag change caused it, or even whether the browser saw the same flag state Flagsmith evaluated on the server. And letting an AI agent silently flip production or staging flags on its own isn't safe. That's why we built **StateWitness**."

---

### Segment 2 — The Core Loop (0:20 – 1:50 | 90 seconds)
**On screen:** Start on Tab 1 (Flagsmith Staging).

1. **0:20 – 0:35 (Trigger a noisy unrelated change first + a breaking change):**
   - Toggle `promo_banner` **ON** in Flagsmith, then toggle `new_checkout` **ON** in Flagsmith.
   - Switch to Tab 2 (`http://localhost:3000/dashboard/`) and click **Poll Flagsmith** (or let the 30s watcher fire automatically).
   > "Watch what happens when two flags change in Flagsmith staging: `promo_banner` and `new_checkout`. Within seconds, StateWitness detects both changes."

2. **0:35 – 0:55 (Visible Agent Reasoning + Zero-Run Decision):**
   - Click `promo_banner` in the left Flag Changes rail to show the **No Tests Selected (Zero-Run Decision)** callout.
   - Click `new_checkout` to show the **Agent Test Selection** panel listing the exact selected checkout tests (`checkout-pro-upgrade`, `checkout-starter-upgrade`) and skipped unrelated tests with reasons.
   > "For `promo_banner`, the agent inspects our tagged test manifest and legitimately decides to run *nothing*, explaining why — zero wasted test noise. For `new_checkout`, it selects only the checkout tests across `free_tier_user` and `beta_user` and runs real headless Chromium Playwright tests."

3. **0:55 – 1:15 (Timeline Hero + Computed Impact + Receipt Parity):**
   - Hover a red diamond (`beta_user` failure) on the **Timeline Hero** chart; briefly click a receipt row to open the **Receipt Inspector** showing the screenshot and `Flagsmith Server` vs. `Observed window.__flags` table.
   - Point to the **Computed Impact** panel (pass rate before vs. after, confidence label, plain-English hedged explanation).
   > "The timeline plots every test run directly against the Flagsmith change markers — green circles for `free_tier_user`, red diamonds for `beta_user`. Every receipt compares Flagsmith's server-side evaluation against `window.__flags` inside the browser to catch state drift. All pass rates and the confidence score are calculated in code, and Gemini only explains those numbers using hedged language."

4. **1:15 – 1:50 (Human-Gated Approval Modal + Safe Revert + Verification Re-run):**
   - Click **Propose Revert...** to open the **Human Approval Required** modal.
   - Highlight the **Current Live Value**, **Revert To Value**, and **Exact Flagsmith Request Preview** (credentials redacted).
   - Check the confirmation box and click **Approve & Apply Revert**.
   - Show the green **Revert Applied, Verified via Readback & Re-tested** banner and the new green pass points appearing on the timeline.
   > "StateWitness never writes to Flagsmith without a human click. The approval modal shows the exact live value, target value, and redacted API request. When I approve, the server runs a stale-change check — refusing with HTTP 409 if someone edited the flag meanwhile — applies the revert, reads it back from Flagsmith, and automatically re-runs the checkout tests until they pass."

---

### Segment 3 — Flagsmith Usage (1:50 – 2:20 | 30 seconds)
**On screen:** Split focus between Tab 3 (`PulseDesk` with `?identity=beta_user` showing observed `window.__flags`), `ApprovalModal` request preview, and `docs/flagsmith-notes.md` operation matrix.

> **Voiceover:**
> "Flagsmith isn't bolted on — remove Flagsmith and StateWitness stops working.
> - Our target app uses the real Flagsmith JS SDK with `flagsmith.identify()` per test identity.
> - Our server polls the Flagsmith Management API, automatically detects v1 vs. v2 feature versioning, and refuses direct writes if Change Requests are enforced.
> - Every test run cross-checks the Flagsmith Edge Identities API against browser `window.__flags`.
> - And every human-approved revert writes through Flagsmith's versioned REST API and verifies via immediate readback."

---

### Segment 4 — Honest Limits (2:20 – 2:40 | 20 seconds)
**On screen:** Tab 2 showing the `SIMULATED` filter toggle (`All Data` / `Real Only`) and `README.md` honesty section.

> **Voiceover:**
> "To be transparent: PulseDesk is our own demo app, so the `new_checkout` failure for `beta_user` is intentional demo behavior, not a bug found in the wild. Any seeded chart history is explicitly tagged `SIMULATED` and kept separate from real runs. Our confidence badge is a simple run-count heuristic over automated tests — never user traffic — scoped to one staging environment. Thanks for watching StateWitness."

---

## Final Hackathon Submission Checklist (Before 8:00 PM IST Nov 29)

- [ ] Push code to a **public GitHub repository** (confirm `.env` is excluded and secret scan is clean).
- [ ] **Star the official Flagsmith repository** (`https://github.com/Flagsmith/flagsmith`).
- [ ] Record and upload the 2–3 minute demo video following the script above.
- [ ] Submit repo URL + demo video link to Toggle Wars (Track 02: AI Agents & Feature Flags) before **8:00 PM IST, Nov 29**.
