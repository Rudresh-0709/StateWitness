# StateWitness Playwright Tests

This directory holds the tagged Playwright suite targeting PulseDesk (`target-app/`).

## Manifest (`tests/manifest.json`)
| Test ID | File | Tags | Identities |
|---|---|---|---|
| `smoke-dashboard-loads` | `tests/smoke-dashboard.spec.ts` | `smoke`, `dashboard` | `free_tier_user`, `beta_user` |
| `checkout-pro-upgrade` | `tests/checkout-pro.spec.ts` | `checkout`, `new_checkout`, `paid-only` | `free_tier_user`, `beta_user` |
| `checkout-starter-upgrade` | `tests/checkout-starter.spec.ts` | `checkout`, `new_checkout` | `free_tier_user`, `beta_user` |
| `export-pro-access` | `tests/export-pro.spec.ts` | `export`, `pro_export`, `paid-only` | `beta_user` |
| `export-free-tier-gate` | `tests/export-gate.spec.ts` | `export`, `pro_export`, `access-control` | `free_tier_user` |
| `export-basic-summary` | `tests/export-basic.spec.ts` | `export`, `smoke` | `free_tier_user`, `beta_user` |

Note: `promo_banner` intentionally has **no dependent tests** so the Phase 4 agent can legitimately select no tests with a clear explanation when `promo_banner` changes.

## Running
- Via StateWitness API (produces a full `Receipt` with screenshot, `window.__flags`, and server-side Flagsmith state):
  `POST http://localhost:4000/api/runs` with `{ "testId": "checkout-pro-upgrade", "identity": "beta_user" }`
- Directly via Playwright CLI:
  `npx playwright test`
