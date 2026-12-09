# Koinos research handoff · December 9, 2026

Start in `C:\Users\XZNON\koinos`. Koinos is a UI-first, multipurpose multiplayer agent workspace. Codegeist is the first demo. The repository holds research only; implementation has not started, by the user's direction, until the agentic workflow is set up.

## Where things stand

- **Decisions.** D01–D23, the second-pass Q items and workflow W1–W4 are approved. [Decision log](DECISIONS.md)
- **Scope.** V1 is a functional product with no cut lines (Q-01), built lightweight. It includes the standalone web app with its own sign-in (D22), bring-your-own agents over MCP (D23), and Atlassian only as an integration (D21).
- **Runtime.** OpenCode drives agent turns through the Koinos MCP bridge (Q-04). SubQ supplies Savant 1.4 for turns and Snap for judgments, with OpenRouter as a second provider (Q-10). First G7 pass: tool calling works end to end; OpenCode v2's Code Mode lets model-written code `fetch` any host, so worker egress must be locked to the gateway and the Koinos API. [G7 results](architecture/experiments/g7/RESULTS.md)
- **Hosting.** One Linux VM with Docker Compose (`web`, `worker`, `postgres`). [Decision log](DECISIONS.md#further-direction--december-9-2026)
- **Workflow.** Opus orchestrator; Opus `planner` and `reviewer`; Sonnet `implementer`; issue-first vertical slices in worktrees; one fresh review; squash on green. Modeled on KnowScroll. [Agentic workflow](AGENTIC-WORKFLOW.md)

## Next

1. Workflow approved (W1–W4); the private repo is [XZNON/koinos](https://github.com/XZNON/koinos), `main` only. [Workflow](AGENTIC-WORKFLOW.md)
2. In a fresh orchestrator session: Phase 0 (AGENTS.md, agent files, hooks, templates, STATUS, CI), then the build spec (Q-14) under `docs/spec/`. From then on `research/` is an archive: link a specific section when needed, never load whole documents. [Rule](AGENTIC-WORKFLOW.md#5-research-is-an-archive-not-working-context)
3. Still needed from the user: OpenRouter key, Atlassian developer site (free, up to 5 users) and `forge login`, the VM.

The SubQ key gives unlimited use until about December 16; judging (reportedly January 5 – February 3, 2027) needs a funded key or OpenRouter. The Devpost rules page refuses automated reading; paste it or read it through Chrome to confirm judging, open-source and Forge Remote rules.

**Timing:** cutoff December 22, 2026 at noon Pacific (December 23, 1:30 a.m. IST). December 21 is the internal target. [Official rules](https://codegeist2026.devpost.com/rules)
