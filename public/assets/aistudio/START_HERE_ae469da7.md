# FlagGuard QA: How to use these files

## Files
| File | Purpose |
|---|---|
| `SPEC.md` | What to build: product, architecture, tech stack, API contracts |
| `AGENTS.md` | Rules the coding agent must follow every turn (put in project root) |
| `PHASES.md` | The 6 build phases, exit criteria and progress tracker |
| `PROMPTS.md` | Copy-paste prompts: kickoff, per-phase, fixes, Gemini runtime prompts |
| `skills/new-phase/SKILL.md` | The skill that runs when you type **new phase** |

## Important: what Google AI Studio can and can't do
- **AI Studio Build mode** is good for the **dashboard** (React + Vite + Tailwind + Gemini API calls).
- **Playwright cannot run inside the AI Studio preview** (it needs a real Node process that launches browsers). So the **runner** and **demo app** must run on your machine.
- Recommended workflow:
  1. Build the dashboard in AI Studio (Phases 1 and 4).
  2. Export to GitHub (or download), then continue the runner, demo app and Flagsmith wiring locally with a coding agent (Claude Code, Gemini CLI, Cursor or Antigravity) using the same `AGENTS.md`.
  3. If your AI Studio build supports a full-stack/Node server, you may try the runner there, but test early.
- Skills are not a native AI Studio feature. The `new phase` behavior works because `AGENTS.md` tells the agent to follow `skills/new-phase/SKILL.md`. In AI Studio, paste `AGENTS.md` into **System instructions** and upload/paste the other files into the first message. In Claude Code or Gemini CLI, put them in the repo and it works natively.

## Steps
1. Create a new folder/repo `flagguard-qa`. Copy all these files in, keeping the structure.
2. Paste the **Kickoff Prompt** from `PROMPTS.md` into AI Studio / your agent, attaching `SPEC.md`, `AGENTS.md`, `PHASES.md`.
3. When a phase is done and tested, type: **new phase**.
4. Hackathon rule check: confirm the event allows AI coding agents (the page says it does) and that code is written during the hacking window (Nov 26-29).

## Secrets
Never paste real keys into prompts. Use `.env` (see `SPEC.md` section 9).
