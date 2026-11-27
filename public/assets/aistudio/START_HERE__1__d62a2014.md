# StateWitness: How to use these files

## Files
| File | Purpose |
|---|---|
| `SPEC.md` | What to build: product, architecture, tech stack, data types, scope limits |
| `AGENTS.md` | Rules the coding agent follows every turn (put in project root) |
| `PHASES.md` | 6 build phases with tasks, exit checks and progress tracker |
| `PROMPTS.md` | Kickoff prompt, dashboard prompt, research prompt, runtime Gemini prompts |
| `skills/new-phase/SKILL.md` | Runs when you type **new phase** |

## What Google AI Studio can and can't do
- **AI Studio Build mode** is good for the **dashboard** (React + Vite + Tailwind + Recharts).
- **Playwright and the watcher cannot run inside the AI Studio preview.** They need a real Node process. Run `server/` and `target-app/` on your machine.
- Workflow:
  1. Build the dashboard in AI Studio with mock data (Phase 5 prompt in `PROMPTS.md`, section 3). You can do this early.
  2. Export to GitHub, then build `server/` and `target-app/` locally with a coding agent (Claude Code, Gemini CLI, Cursor, Antigravity) using the same `AGENTS.md`.
  3. Point the dashboard at `http://localhost:4000`. If the browser blocks it, ask the agent to enable CORS for the dashboard origin.
- Skills are not a native AI Studio feature. `new phase` works because `AGENTS.md` tells the agent to follow `skills/new-phase/SKILL.md`. In AI Studio, paste `AGENTS.md` into **System instructions** and attach the other files to the first message.

## Steps
1. Create a repo `statewitness`. Copy these files in, keeping the structure.
2. Paste the **Kickoff Prompt** (`PROMPTS.md`, section 2) with `SPEC.md`, `AGENTS.md`, `PHASES.md` attached.
3. When a phase passes its exit checks, type **new phase**.
4. Code must be written inside the hacking window (Nov 26 8:00 AM IST to Nov 29 8:00 PM IST). Use 8:00 PM IST as the deadline.

## Secrets
Never paste real keys into prompts. Use `.env` (see `SPEC.md` section 9). Only `VITE_FLAGSMITH_ENV_KEY` (client-side key) is safe in browser code.
