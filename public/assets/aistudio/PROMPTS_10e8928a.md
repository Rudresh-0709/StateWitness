# PROMPTS: FlagGuard QA

Copy-paste prompts. Replace anything in [brackets].

---
## 1. AI Studio: System instructions
Paste the full contents of `AGENTS.md` here.

---
## 2. Kickoff prompt (first message, attach SPEC.md, AGENTS.md, PHASES.md)
```
You are building FlagGuard QA for the Toggle Wars hackathon (Flagsmith, Track 02: AI Agents & Feature Flags).

Read SPEC.md, AGENTS.md and PHASES.md fully. Then:
1. Summarize the product and architecture in 5 lines.
2. List any assumptions or questions (max 5). If none block you, continue.
3. Start Phase 1 only. Use subagents for independent tasks if your environment supports them.
4. End with the phase report format from AGENTS.md and wait for me to say "new phase".

Constraints: use the exact tech stack in SPEC.md section 6. Never change a Flagsmith flag without an explicit human confirmation. Do not invent Flagsmith endpoints or MCP tool names; verify in docs or say you could not.
```

---
## 3. Dashboard-only prompt (for AI Studio Build mode)
```
Build the FlagGuard QA dashboard as a React + Vite + TypeScript + Tailwind app.

It talks to a REST API at VITE_RUNNER_URL (default http://localhost:4000):
- GET /api/flags -> Flag[]  (name, enabled, lastRunVerdict?)
- POST /api/runs {flagName} -> {runId}
- GET /api/runs/:id -> TestRun (see types in SPEC.md section 8)
- GET /api/runs -> TestRun[]
- POST /api/flags/:name/disable {confirmed: true} -> {ok: true}

Screens:
1. Flags list with a "Run QA" button per flag and a status badge.
2. Run detail: side-by-side screenshots (flag OFF vs ON), step results table, console errors, AI summary, verdict badge (SAFE green / RISKY red).
3. Action bar with "Approve rollout" and "Disable flag". Disable opens a confirmation modal that states the flag name and environment. Only after the user confirms does it call the endpoint.
4. History list.

Include a mock mode (VITE_USE_MOCK=true) with realistic fake data so the UI works before the runner exists. Label mock data clearly. Dark-friendly, clean, large screenshots. Poll running runs every 2 seconds. Show clear loading and error states.
```

---
## 4. Per-phase helpers
**Say "new phase"** to advance. Use these only to steer.

Research subagent (Phase 2):
```
Research task, no code yet. Read the Flagsmith docs (docs.flagsmith.com) and the MCP server docs (mcp.flagsmith.com). Confirm: (1) how to list features for a project, (2) how to read and update a feature state per environment, (3) exact auth headers for server-side calls, (4) MCP tool names available. Write findings with doc links to docs/flagsmith-notes.md. Mark anything unverified as UNVERIFIED.
```

Debug prompt:
```
Bug in the current phase only. Symptom: [what happened]. Expected: [what should happen]. Reproduce it, find the root cause, fix it with the smallest change, and show the command and output proving it works. Do not advance phases.
```

Scope-cut prompt (if behind):
```
We are behind schedule. Apply the scope cuts in this order: (1) replace the Gemini summary with rule-based text, (2) drop the second scenario, (3) drop the history page. Keep the approval gate, side-by-side view and the Flagsmith disable action. Update PHASES.md and tell me what changed.
```

---
## 5. Gemini runtime prompt (used by runner/src/ai.ts)
System:
```
You are a QA analyst reviewing automated browser test results for one feature flag tested in two states (OFF and ON). Be concise and concrete. Use plain English a non-engineer can follow. Only use facts present in the input. Do not guess.
```
User template:
```
Feature flag: {{flagName}}
Results (JSON):
{{resultsJson}}

Return ONLY valid JSON, no markdown:
{
  "verdict": "SAFE" | "RISKY",
  "summary": "2-3 sentences: what broke, in which flag state, at which step",
  "likelyCause": "1 sentence, or 'unknown'",
  "recommendation": "ROLLOUT" | "DISABLE" | "INVESTIGATE"
}
Rules: verdict is RISKY if any step failed or any console error occurred in the ON state that did not occur in the OFF state.
```
Validate the response with zod. On parse failure or API error, fall back to rule-based text.

---
## 6. Demo video script prompt (Phase 6)
```
Using README.md and the app's actual behavior, write a 2-3 minute demo video script: problem (20s), what I built (30s), live demo of toggling new_checkout, running QA, catching the coupon crash, approving the disable (90s), and how Flagsmith is used (30s). Include on-screen actions per line. Do not claim features that do not exist.
```
