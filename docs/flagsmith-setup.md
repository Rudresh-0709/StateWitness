# Flagsmith Staging Setup Guide (StateWitness)

Follow these steps to configure the dedicated Flagsmith Cloud staging environment required by StateWitness (`SPEC.md` Sections 0, 9, and 10).

> **Secret hygiene:** Never commit `.env` or paste your Management API key (`FLAGSMITH_API_KEY`) into browser code or chat prompts. Only the client-side Environment Key (`VITE_FLAGSMITH_ENV_KEY`) may reach `target-app`.

---

## 1. Create Project & Staging Environment
1. Sign in to [Flagsmith Cloud](https://app.flagsmith.com/).
2. Create a new project named **`StateWitness`** (or reuse your hackathon project).
3. Create (or select) a single dedicated environment named **`Staging`**.
4. Note these identifiers from Flagsmith settings:
   - **Client-side Environment Key** (Environment Settings -> Keys -> Client-side Environment Key) -> set both `VITE_FLAGSMITH_ENV_KEY` and `FLAGSMITH_ENV_KEY` in `.env`.
   - **Project ID** (from the project URL `/project/<PROJECT_ID>/...`) -> set `FLAGSMITH_PROJECT_ID`.
   - **Environment ID / API Key** (Environment Settings) -> set `FLAGSMITH_ENVIRONMENT_ID`.
   - **Organisation / User API Token** (Account / Organisation API Keys — server-side only) -> set `FLAGSMITH_API_KEY`.

---

## 2. Create the 3 Feature Flags (in `Staging`)
Create the following three boolean flags in the **`Staging`** environment:

| Flag Name | Initial State (`Staging`) | Purpose in `target-app` |
|---|---|---|
| `new_checkout` | `OFF` | Switches Checkout to the redesigned express billing path. When `ON`, checkout deterministically fails for `beta_user` (intentional demo-app behavior). |
| `pro_export` | `OFF` (default) | Unlocks CSV/JSON Pro Export on the Export page. Overridden to `ON` for segment `beta_user`. |
| `promo_banner` | `OFF` | Displays a slim dismissible announcement strip at the top of the app. No Playwright tests depend on it so the agent can legitimately select zero tests. |

---

## 3. Create the 2 Test Identities & `beta_user` Segment
1. In the **`Staging`** environment, open **Identities** and create two identities:
   - **`free_tier_user`**
     - Trait: `plan` = `free`
     - Trait: `tier` = `standard`
   - **`beta_user`**
     - Trait: `plan` = `beta`
     - Trait: `beta_tester` = `true`
2. Open **Segments** and create a segment named **`beta_user`**:
   - Rule: trait `beta_tester` **Exactly Matches** `true` (or `plan` **Exactly Matches** `beta`).
3. Open the **`pro_export`** flag in **`Staging`** -> **Segment Overrides**:
   - Add an override for segment **`beta_user`** setting `pro_export` to **Enabled (`ON`)**.
   - Leave the default environment state of `pro_export` as **Disabled (`OFF`)** so `free_tier_user` receives `OFF` and `beta_user` receives `ON`.

---

## 4. Configure Local `.env`
Copy `.env.example` to `.env` (already ignored by `.gitignore`) and fill in your real keys:

```bash
cp .env.example .env
```

Required values for Phase 1 live verification:
```env
VITE_FLAGSMITH_ENV_KEY=<your-staging-client-side-key>
FLAGSMITH_ENV_KEY=<same-staging-client-side-key>
FLAGSMITH_API_KEY=<your-server-side-api-token>
FLAGSMITH_PROJECT_ID=<your-project-id>
FLAGSMITH_ENVIRONMENT_ID=<your-staging-environment-id>
GEMINI_API_KEY=<your-gemini-key-for-phase-4>
TARGET_APP_URL=http://localhost:5174
SERVER_PORT=4000
POLL_INTERVAL_SECONDS=30
VITE_SERVER_URL=http://localhost:4000
```

---

## 5. Verify Phase 1 Exit Check Manually
1. Start the monorepo with `npm run dev`.
2. Open `http://localhost:5174/?identity=free_tier_user` (or `http://localhost:3000/?identity=free_tier_user`):
   - Confirm `Observed Flag State` reports **Live Flagsmith SDK** and `pro_export = OFF`.
   - Open browser DevTools and verify `window.__flags.pro_export.enabled === false`.
3. Open `http://localhost:5174/?identity=beta_user` (or `http://localhost:3000/?identity=beta_user`):
   - Confirm `Observed Flag State` reports **Live Flagsmith SDK** and `pro_export = ON`.
   - Open browser DevTools and verify `window.__flags.pro_export.enabled === true`.
4. Navigate to **Export**: `beta_user` sees the unlocked Pro CSV/JSON Export button while `free_tier_user` sees the Pro upgrade gate.
