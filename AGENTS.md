# Koinos

Koinos is a multiplayer workspace where people and agents work together in shared rooms. Codegeist (Atlassian hackathon, cutoff 2026-12-22 noon Pacific) is the first demo. Koinos never depends on Atlassian (D21).

## Start with the task

- Read your brief, the issue, and only the `docs/spec/` files they point to. [docs/spec/README.md](docs/spec/README.md) maps topics to files. Read the README of each package you change.
- [docs/STATUS.md](docs/STATUS.md) is coordination state. Handoffs live in the issue or PR: branch and commit, what was verified, next action.
- Decisions live in [research/DECISIONS.md](research/DECISIONS.md) (D01–D23, Q-01–Q-16, W1–W4). Cite the ID when a change depends on one.
- `research/` is an archive. Never read a whole research document; open one section only when a spec line links to it.

## Product invariants

Normative detail and test obligations: [docs/spec/03-invariants.md](docs/spec/03-invariants.md).

- The actor comes from verified identity. Models and incoming events never assign themselves a role. Child work gets at most the authority its dispatch granted.
- I-1: every source compiled into a run's context is readable by every member of the run's output audience, or is a release record covering that audience. The audience is fixed at compile time; the model cannot change it.
- Models propose; code checks structure, authority and effects. Judgments are advisory.
- One worker per atomic task. Attempts are numbered and fenced; only the current attempt closes a task; late results become evidence. External agents hold tasks under a renewable lease (D23).
- An approval binds an exact payload and audience. After a full session transfer every pending send needs fresh approval (D15). When a send's outcome is unknown, tell the user and offer a retry; never resend automatically (D19).
- A committed update and its event are written in one transaction. Consumers tolerate redelivery. Connector sends use the claimed-action protocol, never event replay.
- Models are providers behind the gateway, chosen by configuration (D20). No model runs locally. Worker egress goes only to the gateway and the Koinos API.
- Never invent data, activity or provider output. Label agent-authored content.

## How we work

- Issue first. One vertical slice per `claude/<issue>-<purpose>` worktree from freshly fetched `origin/main`: contract, SQL, use case, API, screen. Keep it under about 2,500 changed non-test lines.
- Write tests first for invariants. Run format, lint, typecheck, unit and real-Postgres integration tests before opening the PR. Never weaken an assertion, skip a test or disable a check to get green.
- Open the PR from the template with `Closes #N`. One fresh review, blocking findings only. Squash on green. Only the orchestrator merges.
- Stay inside the files your brief owns. Never edit another agent's worktree. Keep unrelated cleanup out; remove code your slice makes obsolete.
- Lightweight: one TypeScript monorepo, one web process, one worker process, one Postgres. No Redis, extra queues or microservices; polling before sockets. Use the libraries in [docs/spec/02-stack.md](docs/spec/02-stack.md); a new dependency needs a line in the PR.
- After three failed attempts at the same error, stop and report.

## Safety

- Never push to, commit on or force-push `main`, and never reset or switch the shared checkout. A hook enforces this.
- Never deploy. The user deploys to the server.
- Never print secrets, tokens or env values. Secrets come from the environment; `.env` files are never committed. Tests use disposable data.
