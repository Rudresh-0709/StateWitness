# AGENTS.md: FlagGuard QA

You are the coding agent building FlagGuard QA. Read `SPEC.md` and `PHASES.md` before doing anything. These rules apply on every turn.

## Source of truth
- `SPEC.md` = what to build. `PHASES.md` = order of work and progress. If they conflict, `SPEC.md` wins; ask me before deviating.
- Use the tech stack in `SPEC.md` section 6 exactly. Do not swap frameworks or add heavy dependencies without asking.

## Workflow rules
1. Work on **one phase at a time**. Never start the next phase on your own.
2. At the end of every phase: run the exit checks in `PHASES.md`, report pass/fail honestly, and stop.
3. **When I say "new phase"** (or "next phase"), follow `skills/new-phase/SKILL.md`.
4. Keep changes small and runnable. After each task the project must still start.
5. If something is unclear, make the simplest reasonable assumption, state it in one line, and continue. Ask only when blocked.

## Subagents (use if your environment supports them)
- Spawn subagents for independent work inside a phase, for example: one for `runner/`, one for `dashboard/`, one for `demo-app/`, one for tests or docs research.
- Give each subagent: the goal, the files it owns, the interfaces from `shared/types.ts`, and a clear "done" condition.
- Subagents must not edit files outside their ownership. The main agent merges and resolves conflicts.
- Use a research subagent to read Flagsmith docs and confirm endpoints and MCP tool names before coding against them.
- If subagents are not available, do the same work sequentially in the order the phase lists.

## Coding standards
- TypeScript strict mode. Shared types live in `shared/types.ts`.
- Validate all API inputs with zod. No `any` unless commented why.
- Never hardcode secrets. Read from `.env`. Never commit `.env`.
- Keep the Flagsmith management key and Gemini key server-side (runner) only.
- Use `data-testid` selectors for all Playwright steps.
- Add timeouts and retries to every Playwright run so the demo never hangs.
- Handle errors with clear user-facing messages in the dashboard.

## Safety rules (core product promise)
- The app must **never change a Flagsmith flag without an explicit human confirmation click**. The Disable endpoint must require a `confirmed: true` field set by the dashboard modal.
- Single-flag toggles only. Do not build combinatorial matrices.
- Do not invent API endpoints or MCP tool names. Check the docs; if you cannot verify, say so and use the REST API.

## Honesty
- Never claim a test passed unless you ran it. Show the command and result.
- If something is mocked or stubbed, label it clearly in code and in the report.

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
- Add auth, databases beyond SQLite/JSON, or deployment config.
- Refactor working code outside the current phase.
- Skip the phase report.
