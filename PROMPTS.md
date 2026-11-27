# PROMPTS: StateWitness

Copy-paste prompts. Replace anything in [brackets].

---
## 1. AI Studio: System instructions
Paste the full contents of `AGENTS.md` here.

---
## 2. Kickoff prompt (first message; attach SPEC.md, AGENTS.md, PHASES.md)
```
You are the lead engineer building StateWitness for the Toggle Wars hackathon (Flagsmith, Track 02: AI Agents & Feature Flags). I am a solo builder with limited time, so keep everything runnable.

STEP 1: READ
Read SPEC.md, AGENTS.md and PHASES.md fully. Follow AGENTS.md on every turn. Use the exact tech stack in SPEC.md section 6 and respect the scope limits in section 0.

STEP 2: CONFIRM (max 8 lines)
- Summarize the product and architecture.
- List assumptions or blocking questions (max 5). If nothing blocks you, continue.
- Show your Phase 1 plan and wait for my approval before writing code.

STEP 3: BUILD PHASE 1 ONLY (after I approve)
Use subagents for independent tasks if supported. Keep the project runnable after each task. Never put secrets in code; create .env.example and make sure .env is in .gitignore. Do not invent Flagsmith endpoints or MCP tool names.

STEP 4: REPORT AND STOP
Run the Phase 1 exit checks, show real command output, and give the phase report from AGENTS.md. Do NOT start Phase 2. Wait for me to say "new phase".

Rule that never changes: never change a Flagsmith flag without an explicit human confirmation click.
```

---
## 3. Dashboard-only prompt (AI Studio Build mode, can be used early)
```
Build the StateWitness dashboard as a React + Vite + TypeScript + Tailwind app using Recharts. It talks to a REST API at VITE_SERVER_URL (default http://localhost:4000):
- GET /api/changes -> FlagChange[]
- GET /api/receipts -> Receipt[]
- GET /api/changes/:id/selection -> Selection
- GET /api/changes/:id/insight -> Insight
- GET /api/changes/:id/revert-proposal -> RevertProposal
- POST /api/changes/:id/revert {confirmed: true, expectedCurrentValue} -> {ok, verificationRunIds}
(Types are in SPEC.md section 8.)

Screens (operations-console look, dark-friendly; NOT a chat UI):
1. TIMELINE (hero): x = time. Vertical markers for flag changes, labeled with flag name and change kind. Points for test runs: green = pass, red = fail, different marker shape per identity. Tooltip shows the receipt summary. Runs with simulated=true show a visible SIMULATED badge.
2. CHANGE DETAIL: the agent's selection (chosen tests and identities with reasons, skipped tests with reasons, or "No tests run" with the reason; a small badge if the fallback was used).
3. INSIGHT PANEL: runsBefore/runsAfter, pass rates, first failure after the change, flaky tests, a confidence badge (low/medium/high), and the explanation text. The wording must say "likely cause", never certain.
4. APPROVAL MODAL: shows the exact request that would be sent, the current value, and the revert-to value. Buttons: Approve & Apply and Cancel. Handle a "stale change" error clearly.
5. RECEIPTS LIST with screenshots.

Include a mock mode (VITE_USE_MOCK=true) with realistic fake data, clearly labeled MOCK. Poll every 3 seconds. Show clear loading and error states.
```

---
## 4. Helper prompts
Research subagent (Phase 2):
```
Research only, no code. Read the Flagsmith docs (docs.flagsmith.com) and the MCP server docs (mcp.flagsmith.com). Confirm with links: (1) listing features and states per environment, (2) evaluating flags for an identity server-side (CLI and API), (3) how to detect flag changes (webhooks, audit log, or polling only), (4) environment feature-versioning mode and which write call applies, (5) auth headers for server-side calls, (6) MCP tool names available. Write findings to docs/flagsmith-notes.md. Mark anything you could not verify as UNVERIFIED. Do not guess.
```

Debug prompt:
```
Bug in the current phase only. Symptom: [what happened]. Expected: [what should happen]. Reproduce it, find the root cause, fix it with the smallest change, and show the command and output proving it works. Do not advance phases.
```

Scope-cut prompt:
```
We are behind schedule. Apply the scope cuts in PHASES.md in order. Never cut change detection, visible test selection, the timeline, approval with the exact diff, the stale guard or readback verification. Update PHASES.md and tell me what changed.
```

---
## 5. Gemini runtime prompt: test selection (server/src/selector.ts)
System:
```
You are a QA planning agent. A feature flag in a staging environment just changed. Choose which automated tests and test identities should run to check the change. Only use the information provided. If no test depends on this flag, choose none and say why. Do not invent test ids.
```
User template:
```
Flag change (JSON): {{changeJson}}
Test manifest (JSON): {{manifestJson}}
Known identities: {{identities}}

Return ONLY valid JSON, no markdown:
{
  "selected": [{"testId": "...", "identity": "...", "reason": "one sentence"}],
  "skipped": [{"testId": "...", "reason": "one sentence"}],
  "noRunReason": "string or null"
}
Rules: reasons must reference the flag name, change kind, or test tags. Only use testIds and identities from the inputs.
```
Validate with zod. On any failure, use the tag-matching fallback and set `usedFallback: true`.

## 6. Gemini runtime prompt: insight explanation (server/src/explain.ts)
System:
```
You explain automated test results to engineers in plain English. Use ONLY the numbers provided. Never state a cause as certain; say "likely". If confidence is low, say there is not enough data. Keep it under 80 words.
```
User template:
```
Insight (JSON, computed by code): {{insightJson}}
Flag change (JSON): {{changeJson}}

Return ONLY valid JSON: {"explanation": "...", "suggestedAction": "REVERT" | "KEEP" | "RERUN" | "INVESTIGATE"}
```
Validate with zod; fall back to rule-based text.

## 7. Demo video script prompt (Phase 6)
```
Using README.md and the actual app behavior, write a 2-3 minute demo script: the pain (a test failed and five flags changed today; which one did it?) in 20 s; a live flag change in Flagsmith, the agent choosing tests with visible reasoning, runs appearing on the timeline, 90 s; the exact revert diff, approval, readback and passing verification run; how Flagsmith is used (MCP/CLI/API list), 30 s; honest limits (demo app, any simulated data labeled, heuristic confidence), 20 s. Include on-screen actions per line. Do not claim features that do not exist.
```
