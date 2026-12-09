# How we build Koinos with agents

December 9, 2026 · Proposal for review. Nothing is set up yet.

The main Claude Code session (Opus) orchestrates. It keeps the plan, the status and the user's decisions, and it does not write product code. Opus subagents plan and review. Sonnet subagents implement. The working model is the KnowScroll repository, adjusted with what the evidence below supports. V1 must stay lightweight: full scope (D-log Q-01), simplest implementation, no process for its own sake.

## 1. What we take from KnowScroll

[KnowScroll](https://github.com/KnowScroll/knowscroll) encodes the unit of work and the gates in the repository. The orchestrator/subagent split lives in how its sessions are driven, so Koinos adds it as agent definitions.

| Practice | KnowScroll | Koinos |
| --- | --- | --- |
| Agent instructions | `CLAUDE.md` is one line, `@AGENTS.md`. `AGENTS.md` is a short, dense rule list: where to start, product invariants, how we work, safety. | Same. Written by hand, under about 100 lines. |
| Unit of work | Issue first. Issue template: Outcome, Scope, Depends on, Owner, Contracts, Verification required, Definition of done. | Same template. |
| Branch and size | One vertical slice per `claude/<issue>-<purpose>` worktree from freshly fetched `origin/dev`. Contract → SQL → use case → API → screen. Split by slice, never by layer; under about 2,500 changed non-test lines. | Same, from `origin/main`. |
| Checks | Local format, lint, typecheck, unit and real-Postgres integration tests; the same in CI, plus import boundaries, unused-code and migration-hazard checks. | Format, lint, typecheck, unit, real-Postgres integration, build. Add boundary checks only if drift appears. |
| Review | One reviewer with fresh context, blocking findings only (correctness, spec conformance, privacy, reliability, code quality). Fix, re-review only what changed. No closure rounds. | Same, as the `reviewer` subagent. |
| Merge | Squash on green. Never weaken an assertion or skip a check to get green. Agents may merge their own PRs into `dev`; `main` is owner-only. | Decision needed (§5). |
| Status and handoff | `docs/STATUS.md` per phase. Handoffs live in the issue or PR: branch and commit, what was verified, the next action. PR template ends with "Not proved / remaining". | Same. |
| Decisions | Numbered decision log; PR bodies quote the owner's words ("Q20 A"). | Already in place: `research/DECISIONS.md`. |
| Guardrail | A `PreToolUse` hook refuses any command that would update `main` or deploy production, with its own tests in CI. | Same idea, smaller. |
| Context loading | `pnpm issue-context <n>` prints the goal, criteria, owning files and decision excerpts, so a fresh agent reads only what the issue needs. Every module has a README. | Start with reading pointers in the issue body and small spec files. Write a tool only if briefs get long. |
| Anti-ceremony | An explicit "not part of the process" list. KnowScroll retired its earlier, heavier "Software Factory" process. | Same list (§4). |

## 2. What the evidence says

| Finding | Strength | Source |
| --- | --- | --- |
| An Opus lead with Sonnet workers beat single-agent Opus by 90% on Anthropic's research eval, using about 15× the tokens. Vague briefs caused duplicated work and gaps; each brief needs an objective, output format, tool guidance and boundaries. Coding parallelises less well than research. | Official, measured (research tasks) | [Anthropic multi-agent system](https://www.anthropic.com/engineering/multi-agent-research-system) |
| Parallel agents work when tasks are independent and each has its own pass/fail. When they hit the same problem they overwrite each other. New features broke old ones until CI and stricter checks were added. The verifier must be nearly perfect, and test output should be short and readable by an agent. | Official, measured | [Anthropic C compiler](https://anthropic.com/engineering/building-c-compiler) |
| Give the agent a check to run. Enforce rules with hooks and tests, not CLAUDE.md prose, because prose can be lost in compaction. Use a fresh-context reviewer against the spec and tell it to skip style. Keep hooks few. Write a spec, then build it in a fresh session. | Official | [Best practices](https://code.claude.com/docs/en/best-practices.md) |
| Subagents get a fresh context; only their final summary returns. `model`, `effort`, `tools`, `isolation: worktree`, `maxTurns`, `hooks` and `autoCompactWindow` are frontmatter fields. Nesting is allowed to three levels. | Official | [Subagents](https://code.claude.com/docs/en/sub-agents.md) |
| A subagent in a worktree does **not** load the root CLAUDE.md or `.claude/rules/`. In hooks, `$CLAUDE_PROJECT_DIR` points at the main checkout; use the hook's `cwd` input. Worktree merge-back is not automated. | Official | [Worktrees](https://code.claude.com/docs/en/worktrees.md) |
| Compaction keeps the root CLAUDE.md and auto memory, not nested or path-scoped rules. A `SessionStart` hook with matcher `compact` can re-inject state. Keep CLAUDE.md under 200 lines. | Official | [Context window](https://code.claude.com/docs/en/context-window.md), [Memory](https://code.claude.com/docs/en/memory.md) |
| A hand-written AGENTS.md helped slightly; an LLM-generated one lowered success by about 3% and raised cost by over 20%. | Measured, cited second-hand | [Osmani](https://addyosmani.com/blog/code-agent-orchestra/) |
| Most failures trace to a bad spec, not missing orchestration. Heavy agent workflows can hurt capable models. Kill and reassign an agent after about three loops on the same error. | Anecdotal | [Osmani](https://addyosmani.com/blog/code-agent-orchestra/), [counter-view](https://dev.to/nek12/claude-pilled-why-complex-agent-workflows-are-working-against-you-222j) |
| Model precedence: per-call `model`, then frontmatter, then `CLAUDE_CODE_SUBAGENT_MODEL`, then the parent. `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` overrides all. Some users report frontmatter being ignored. | Official plus anecdotal bug reports | [Subagents](https://code.claude.com/docs/en/sub-agents.md), [issue 43869](https://github.com/anthropics/claude-code/issues/43869) |
| Spec Kit, BMAD, OpenSpec: portable but ceremony-heavy for small changes. Swarm orchestrators (claude-flow and similar): no credible measurements. Agent teams: experimental peer model, token-heavy, not a hierarchy. Parallelism "sweet spots" and 3–5× speed-ups: unmeasured. | Anecdotal or official notes | [SDD comparison](https://dev.to/willtorber/spec-kit-vs-bmad-vs-openspec-choosing-an-sdd-framework-in-2026-d3j), [Agent teams](https://code.claude.com/docs/en/agent-teams.md) |

**Conclusion.** The spec, the checks and the briefs matter more than the orchestration machinery. Use native subagents, hooks, worktrees and one fresh review. Freeze contracts before fanning out. Keep parallel implementers to two or three.

## 3. Proposed setup

### Roles

| Role | Model and effort | Tools | Job | Returns |
| --- | --- | --- | --- | --- |
| Orchestrator (main session) | Opus | All | Keeps `docs/STATUS.md`, the issue queue and the decision log. Writes briefs, asks the user, decides merge order. Reads receipts and review verdicts, not diffs. Writes no product code. | — |
| `planner` | Opus, high | Read, Grep, Glob, Bash (read-only git and `gh`), Write limited to `docs/` | Turns an issue into a slice plan: files and modules, contracts touched, tests to write first, acceptance checks. Also writes the build spec. | Plan in the issue or a spec file; ≤150-word summary |
| `implementer` | Sonnet, medium, `isolation: worktree`, `maxTurns` about 60 | Read, Edit, Write, Bash, Grep, Glob; no `Agent` | Builds one slice from its brief, test-first for invariants, runs the checks, opens the PR with the template. | PR link, checks run, what is not proved; ≤150 words |
| `reviewer` | Opus, high | Read, Grep, Glob, Bash (git diff, test runs) | Fresh-context review of the PR against the issue, spec and AGENTS.md. Blocking findings only; skips style. | Verdict and findings with file:line; ≤200 words |
| `scout` | Haiku or Sonnet, low | Read, Grep, Glob | Finds code and facts for the orchestrator so its context stays clean. Also override the built-in `Explore` to a smaller model, since it otherwise inherits Opus. | file:line table |

Each agent's prompt starts with "Read AGENTS.md", because worktree subagents do not load the root CLAUDE.md. Models are pinned in frontmatter. Do not set `CLAUDE_CODE_SUBAGENT_MODEL` or its `_FORCE` variant. After the first runs, confirm in `/usage` that each agent ran on its pinned model.

### Brief template (orchestrator to subagent)

Objective and issue link · modules and files this agent owns, and what it must not touch · contracts and spec sections to honour · acceptance checks and the commands that prove them · out of scope · output format with a word limit.

### Lifecycle of one slice

1. The orchestrator opens the issue from the template, with reading pointers.
2. `planner` writes the slice plan into the issue. The orchestrator checks it against the spec. The user is asked only when a decision is new.
3. `implementer` builds it in its own worktree, writing tests first for invariants, and opens the PR.
4. CI and the local checks pass.
5. `reviewer` reviews with fresh context. The `implementer` fixes blocking findings; the reviewer re-checks only those.
6. Squash-merge on green (merge authority per §5). The orchestrator updates `docs/STATUS.md` and the issue handoff.

After three failed attempts at the same error, the orchestrator stops that agent and re-briefs or reassigns.

### Phases for V1

| Phase | Work | Parallelism |
| --- | --- | --- |
| 0 · Workflow | AGENTS.md (hand-written with you), CLAUDE.md, the four agent files, `.claude/settings.json` hooks, issue and PR templates, `docs/STATUS.md`, CI skeleton. | One implementer, one review |
| 1 · Build spec (Q-14) | Glossary, stack, package layout, DDL, state transitions, HTTP API and MCP tool contracts, and the slice list with dependencies. Small files under `docs/spec/` so each agent reads only its part. Freezes the contracts. | `planner`, then `reviewer`, then your approval |
| 2 · Walking skeleton | Repo scaffold, Postgres, web app shell with sign-in, one message round trip, CI green. Everything depends on it. | Serial |
| 3 · Slices | Independent slices along the frozen contracts, for example: rooms and chat; tasks, handoffs and approvals; agent runtime (gateway, bridge, OpenCode worker); BYO agents over HTTP MCP; Forge entry and Jira connector; judgments. | Two or three implementers at once, each in its own worktree and modules; one reviewer per PR |
| 4 · Integration and demo | Three-account journeys, two-site Forge install, demo mode, video, setup instructions. | Mostly serial |

### Context management

- AGENTS.md stays short and hand-written. Detail lives in `docs/spec/` files and module READMEs, read on demand.
- State lives in files and GitHub (`docs/STATUS.md`, issues, PRs), never only in chat. Subagents return references and short receipts.
- The orchestrator compacts at slice boundaries with a focus on STATUS, and clears between phases after a `/handoff`. A `SessionStart` hook with matcher `compact` re-injects the head of `docs/STATUS.md`.
- Rules that must survive compaction become hooks or permission rules, not prose.

### Gates

- `PreToolUse` on Bash: refuse pushes to `main` and merges into `main` outside the agreed path (KnowScroll's hook, smaller, with a test).
- `implementer` agent-level `Stop` hook: typecheck, lint and unit tests in the hook's `cwd`; exit 2 sends it back to work.
- `PostToolUse` on Edit and Write: format the edited file.
- CI on every PR: format, lint, typecheck, unit, integration against a real Postgres service, build. Required to merge.
- Tests first for the core invariants: authorization, the disclosure rule I-1, claims and attempt fencing, approval retirement on transfer (D15), external-agent leases (D23).

## 4. Not part of the process

Spec Kit, BMAD, OpenSpec, Taskmaster, swarm orchestrators and agent teams. More than three parallel implementers. Review rounds about earlier reviews. Hashes, manifests or essays as evidence. The Workflow tool is used only when you ask for a deliberate fan-out, such as a pre-submission audit. `/batch` only for mechanical sweeps.

**Lightweight V1, on the product side.** One TypeScript monorepo. One server process, one worker process, one Postgres. One React app used both standalone and as the Forge Custom UI. No Redis, no separate queue service, no microservices; polling before sockets (DC-4). The build spec picks boring, well-known libraries.

## 5. Research is an archive, not working context

`research/` was written to decide the implementation. Agents do not read it by default. Phase 1 distills it into the build spec under `docs/spec/`, which becomes the working source. Where a spec line needs its reasoning, it links one specific section (for example `research/architecture/05-USE-CASES-AND-LIFECYCLE.md#48-information-flow-invariant-and-release-modes`), never a whole document. Briefs, issues and AGENTS.md follow the same rule: point to the exact file and section, or nothing. AGENTS.md states it in one line.

## 6. Workflow decisions · December 9, 2026

| # | Decision |
| --- | --- |
| W1 | Private GitHub repository: [XZNON/koinos](https://github.com/XZNON/koinos). Done. |
| W2 | `main` only; every change through a PR. |
| W3 | The orchestrator may squash-merge a PR once CI is green and the review has no blocking finding. The user deploys to the server. |
| W4 | Sessions: one orchestrator session per phase, started fresh from `docs/STATUS.md` (§7). |

## 7. Sessions

One orchestrator session runs a whole phase; subagents do the work inside it. Start a fresh session at each phase boundary (0+1, 2, 3, 4), or when a long phase has been compacted several times. Each new session starts from `docs/STATUS.md` and the open issues, not from chat history. The laptop must stay on while background subagents run.
