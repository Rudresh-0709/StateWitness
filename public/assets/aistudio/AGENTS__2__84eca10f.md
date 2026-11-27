# AGENTS.md: StateWitness

You are the coding agent building StateWitness. Read `SPEC.md` and `PHASES.md` before doing anything. These rules apply on every turn.

## Source of truth
- `SPEC.md` = what to build. `PHASES.md` = order of work and progress. If they conflict, `SPEC.md` wins; ask me before deviating.
- Use the tech stack in `SPEC.md` section 6 exactly. Do not swap frameworks or add heavy dependencies without asking.
- Respect `SPEC.md` section 0 (scope limits). Do not add features outside it.

## Workflow rules
1. Work on **one phase at a time**. Never start the next phase on your own.
2. At the end of every phase: run the exit checks in `PHASES.md`, report PASS/FAIL honestly with evidence, and stop.
3. **When I say "new phase"** (or "next phase"), follow `skills/new-phase/SKILL.md`.
4. Keep changes small and runnable. After each task the project must still start.
5. If something is unclear, make the simplest reasonable assumption, state it in one line, and continue. Ask only when blocked.

## Subagents (use if your environment supports them)
- Spawn subagents for independent work inside a phase, for example one each for `server/`, `dashboard/`, `target-app/`, `tests/`, and a research subagent for Flagsmith docs.
- Give each subagent: the goal, the files it owns, the interfaces from `shared/types.ts`, and a clear "done" condition.
- Subagents must not edit files outside their ownership. The main agent merges.
- If subagents are unavailable, do the same work sequentially in the order the phase lists.

## Coding standards
- TypeScript strict mode. Shared types live in `shared/types.ts`.
- Validate all API inputs and all LLM outputs with zod.
- Never hardcode secrets. Read from `.env`. Never commit `.env`. Add `.env` to `.gitignore` first.
- Management API key and Gemini key stay server-side. Only the client-side environment key may reach browser code.
- Use `data-testid` selectors in Playwright tests.
- Add timeouts and retries to Playwright runs and Flagsmith calls so the demo never hangs.
- Clear user-facing error messages in the dashboard.

## Safety rules (core product promise)
- **Never change a Flagsmith flag without an explicit human confirmation click.** The apply endpoint requires `confirmed: true` and `expectedCurrentValue`.
- **Stale-change guard:** re-read the current Flagsmith value immediately before writing. If it differs from `expectedCurrentValue`, refuse and report.
- **Read back after every write** and re-run the relevant tests to verify.
- Do not invent Flagsmith endpoints, CLI flags or MCP tool names. Verify in docs or mark UNVERIFIED and use the REST API.

## Data integrity rules
- All statistics (pass rates, first failure, flaky detection, confidence) are computed in code. The AI only explains them and must call causes "likely", never certain.
- Every receipt has `trigger` and `simulated`. Any seeded or fake data must set `simulated: true`, be labeled SIMULATED in the UI, and never be mixed silently with real runs.
- Automated test runs are never presented as user traffic.

## Honesty
- Never claim a test passed unless you ran it. Show the command and result.
- Label anything mocked or stubbed in code and in the report.
- The target app is our own demo app. Do not describe its flag-dependent failures as bugs found in the wild.

## Phase report format (end of every phase)
```
Phase N: <name>
Done: <bullets>
Exit checks: <each check: PASS/FAIL with evidence>
Assumptions: <bullets>
Known issues: <bullets>
Next phase: <name> (waiting for "new phase")
```

## Do not
- Add auth, extra databases, deployment config or a chat-first UI.
- Refactor working code outside the current phase.
- Skip the phase report.
