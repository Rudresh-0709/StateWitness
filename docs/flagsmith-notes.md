# Flagsmith Integration & API Verification Notes (StateWitness)

Verified against Flagsmith official documentation (`docs.flagsmith.com`) and MCP documentation (`mcp.flagsmith.com`) during Phase 2. Anything that could not be directly verified without live credentials/handshake is explicitly marked **`UNVERIFIED`**.

---

## 1. Operation Matrix (MCP vs CLI vs REST API)

| Operation | Chosen in StateWitness | Verification Status | Notes |
|---|---|---|---|
| List features & environment states (`snapshot`) | **REST API** (Management API) | **VERIFIED** | `GET /api/v1/projects/{project_id}/features/` + `GET /api/v1/environments/{env_api_key}/featurestates/` |
| Evaluate flags for an identity (`evaluateIdentity`) | **REST API** (Edge Identities API) | **VERIFIED** | `GET https://edge.api.flagsmith.com/api/v1/identities/?identifier={id}&transient=false`. CLI alternative (`flagsmith evaluate --identity <id>`) also verified. |
| Detect flag changes (`watcher`) | **REST API Polling** (30s snapshot diff) | **VERIFIED** | Polling every `POLL_INTERVAL_SECONDS` (default 30s) works locally without exposing a public webhook URL. Audit Log Webhooks also verified as an optional push path. |
| Detect versioning mode (`detectVersioningMode`) | **REST API** (Management API) | **VERIFIED** | `GET /api/v1/environments/{env_api_key}/` returns `use_v2_feature_versioning` and `minimum_change_request_approvals`. |
| Apply revert (`applyChange`, Phase 5 gated) | **REST API** (v1 `PUT` or v2 `__future__` `PATCH`) | **VERIFIED** (with change-request guard) | Refuses writes when Change Requests are required (`minimum_change_request_approvals != null` or `409 change_requests_enabled`). |
| Read back after write (`readBack`) | **REST API** (Management API) | **VERIFIED** | Re-reads live state immediately via `snapshot()` after write. |
| MCP Server (`https://mcp.flagsmith.com`) | Documented / Optional | **PARTIALLY VERIFIED (`UNVERIFIED` exact tool names)** | Hosted Streamable HTTP server & `Authorization: Api-Key` header verified; exact individual MCP tool schema names could not be queried without live OAuth/API handshake, so REST API is used directly per `AGENTS.md`. |

---

## 2. Authentication Headers (VERIFIED)

1. **Management / Admin REST API** (`https://api.flagsmith.com`):
   - Header: `Authorization: Api-Key <FLAGSMITH_API_KEY>` (Organisation Master API Key; personal tokens use `Authorization: Token <TOKEN>`).
   - **Server-side only.** Never expose `FLAGSMITH_API_KEY` to browser code. Do not pass a Server-side SDK key (`ser.*`) as a Management API key — Flagsmith returns `401: Valid Master API Key not found`.
2. **Edge / Client SDK Evaluation API** (`https://edge.api.flagsmith.com`):
   - Header: `X-Environment-Key: <FLAGSMITH_ENV_KEY>`
   - Safe for `target-app` (`VITE_FLAGSMITH_ENV_KEY`) and also used server-side by `evaluateIdentity()` and as a read-only `GET /api/v1/flags/` snapshot fallback if Management API auth is unavailable.
3. **Flagsmith MCP Server** (`https://mcp.flagsmith.com`):
   - Header: `Authorization: Api-Key <FLAGSMITH_API_KEY>` (or interactive OAuth).

---

## 3. Verified REST Endpoints

### A. List Features & Feature States per Environment
- **Features catalog (maps numeric `feature` ID -> `name`)**:
  - `GET https://api.flagsmith.com/api/v1/projects/{project_id}/features/`
  - Header: `Authorization: Api-Key <FLAGSMITH_API_KEY>`
- **Environment feature states**:
  - `GET https://api.flagsmith.com/api/v1/environments/{environment_api_key}/featurestates/`
  - Header: `Authorization: Api-Key <FLAGSMITH_API_KEY>`
  - Note: Environment endpoints use the environment's `api_key` (same value as `FLAGSMITH_ENV_KEY`). If `FLAGSMITH_ENVIRONMENT_ID` is numeric rather than an API key, the server can resolve `api_key` via `GET https://api.flagsmith.com/api/v1/projects/{project_id}/environments/`.

### B. Server-Side Identity Evaluation
- **Edge Identities API (VERIFIED — primary)**:
  - `GET https://edge.api.flagsmith.com/api/v1/identities/?identifier={identity}&transient=false`
  - Header: `X-Environment-Key: <FLAGSMITH_ENV_KEY>`
  - Response returns `flags: [{ feature: { id, name }, enabled, feature_state_value }]` and `traits: [...]`.
- **Flagsmith CLI (VERIFIED — documented alternative)**:
  - `flagsmith evaluate --identity <identity_identifier>` (alias `flagsmith eval`). Supports `--trait <key=value>`, `--js`, and `--test`.

### C. Change Detection (Webhooks vs Polling)
- **Audit Log Webhooks (VERIFIED)**:
  - Flagsmith supports outbound HTTP `POST` Audit Log Webhooks with `related_object_type` values including `FEATURE`, `FEATURE_STATE`, `SEGMENT`, `ENVIRONMENT`, `CHANGE_REQUEST`, `EDGE_IDENTITY`, and `EF_VERSION`.
  - Requires a publicly reachable HTTPS endpoint; unsuitable as the sole mechanism for a local staging demo.
- **Snapshot Polling (Chosen in StateWitness)**:
  - `server/src/watcher.ts` polls `snapshot()` every `POLL_INTERVAL_SECONDS` (default `30`s), diffs consecutive snapshots into `FlagChange` records (`toggle`, `value`, `rollout`, `rule`, `unknown`), and persists them locally.

### D. Environment Feature Versioning Mode & Writes
- **Detect Mode (VERIFIED)**:
  - `GET https://api.flagsmith.com/api/v1/environments/{environment_api_key}/`
  - Key fields:
    - `use_v2_feature_versioning: boolean`
    - `minimum_change_request_approvals: number | null`
- **v1 Environments (`use_v2_feature_versioning: false`)**:
  - Update environment default state via:
    `PUT https://api.flagsmith.com/api/v1/environments/{environment_api_key}/featurestates/{feature_state_id}/`
  - Body: `{ "enabled": <bool>, "feature_state_value": <string | null>, "feature": <feature_id> }`.
- **v2 Environments (`use_v2_feature_versioning: true`)**:
  - Legacy `PUT /environments/{api_key}/featurestates/{id}/` returns **`400 Bad Request`** on v2 environments.
  - Verified native versioning endpoints:
    - `GET /api/v1/environments/{env}/features/{feature}/versions/`
    - `POST /api/v1/environments/{env}/features/{feature}/versions/` (draft creation; `publish_immediately` rejected with `409 Conflict` / `change_requests_enabled` if Change Requests are active)
    - `POST /api/v1/environments/{env}/features/{feature}/versions/{uuid}/publish/`
  - Verified versioning-agnostic experimental update endpoint (publishes a new v2 version automatically when Change Requests are off):
    - `PATCH https://api.flagsmith.com/api/__future__/environments/{environment_api_key}/features/{feature_id}/`
    - Body: `{ "environment_default": { "enabled": <bool>, "value": <typed_value_or_null> } }`
- **Change Requests Enforced**:
  - When `minimum_change_request_approvals !== null` (or the API responds `409 change_requests_enabled`), StateWitness refuses direct mutation with a clear user-facing error explaining that Change Requests are enabled on the environment.

---

## 4. Items Marked `UNVERIFIED`
1. **Exact MCP Tool Names (`mcp.flagsmith.com`)**: `UNVERIFIED`. Official docs confirm the hosted Streamable HTTP MCP server (`https://mcp.flagsmith.com`), `Authorization: Api-Key` authentication, and feature/segment/change-request capabilities, but the exact JSON-RPC tool identifiers require a live MCP `tools/list` handshake. StateWitness therefore uses the verified REST Management + Edge APIs directly.
2. **Native v2 `POST /versions/` inline state-diff payload (`feature_states_to_update`)**: `UNVERIFIED` field-by-field schema in public snippets. For v2 environments without Change Requests, StateWitness uses the verified `PATCH /api/__future__/environments/{env}/features/{feature_id}/` endpoint and refuses unsupported segment/rule writes clearly.
3. **Audit Log REST Polling Endpoint pagination & filter params**: `UNVERIFIED`. Snapshot diffing via `featurestates/` is deterministic, version-agnostic for reads, and does not rely on Audit Log REST filters.

---

## 5. Documentation References
- Flagsmith Management & Admin API: https://docs.flagsmith.com/clients/rest/
- Flagsmith Feature Versioning v2: https://docs.flagsmith.com/advanced-use/feature-versioning
- Flagsmith Edge Identities API: https://docs.flagsmith.com/clients/rest/#edge-api
- Flagsmith Audit Log Webhooks: https://docs.flagsmith.com/system-administration/webhooks
- Flagsmith CLI: https://docs.flagsmith.com/clients/cli
- Flagsmith MCP Server: https://mcp.flagsmith.com / https://docs.flagsmith.com/
