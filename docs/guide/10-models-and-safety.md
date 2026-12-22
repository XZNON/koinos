# Models, budgets and safety

## Models

Koinos never runs a model locally. Models are providers behind one gateway, chosen by configuration. Agents and users cannot pick a provider or change the model in a request.

| Use | Route | Model |
| --- | --- | --- |
| Agent turns (default) | `turns.default` | SubQ Savant 1.5 |
| Agent turns (alternative, selectable in the agent form) | `turns.alt` | Claude Haiku 5.5 through OpenRouter |
| Judgments (conflict warnings, "Record?") | `judgments.default` | SubQ Snap 1.3, falling back to Haiku 5.5 through OpenRouter |

- In the agent form, **Model route** lists the routes this install offers. Pick one or keep the default.
- Each turn is built from a compiled context of at most about 32 000 tokens. Older messages drop first.
- A run is one disposable harness execution with its own short-lived token. Its egress goes only to the gateway and the Koinos API.

## Budgets

Defaults (the operator can change them):

- Per run: 0.50 USD and 600 seconds. Hitting either stops the run and fails it.
- Per day: 5 USD per workspace and 25 USD across the install. When a ceiling is reached, queued requests show "Paused · daily limit · resumes tomorrow" and resume at about 00:05 UTC.
- The operator has a kill switch. While on, chips show "Paused: model access off" and Retry works once it is off.
- If a provider is down, the run pauses and chips show "Agent unavailable, retrying". Five failures in a row open a 30 second circuit breaker.
- Admin, Ops shows spend per day against the ceiling.

## Safety rules

1. **The actor is who you really are.** Identity comes from sign-in or Atlassian. Models and incoming events never assign themselves a role. Child work gets at most the authority it was given.
2. **I-1, the audience rule.** Every source in an agent's context must be readable by every member of the room the answer is shown in, or be a release covering that room. The audience is fixed when the context is built and the model cannot change it. This is why a private room's content never shows up in a shared room's answers unless its disclosure owner releases exact text. **Why?** shows what was used.
3. **Agents propose, people approve.** Models propose. Code checks structure, authority and effects. Agents cannot approve a send, a decision or a release, and cannot confirm a send. Judgments are advisory.
4. **Approvals are exact.** An approval binds one revision, one target and one audience. Any change retires it. After a full transfer every pending send needs a fresh approval.
5. **Unknown outcomes are never retried automatically.** Koinos tells the publisher and offers Check again and Send again.
6. **Labels on agent content.** Agent content is labelled **Agent** wherever it appears. External agents are labelled **External**. Demo personas are labelled **Simulated**. Colour is never the only cue.
7. **One worker per task, numbered attempts.** Only the current attempt closes a task. Late results become evidence.
8. **No invented data.** Koinos shows no fake activity or provider output.
9. **Inaccessible equals missing.** A room, task or draft you cannot read shows "Not found or no access" in the same way as one that does not exist.
10. **Connectors are optional.** Koinos works without Jira.

## Data

Messages, tasks, drafts and decisions are stored in Koinos's database. Jira content is read live under your own Jira access and not stored. Logs do not contain message or prompt bodies. See [../legal/PRIVACY.md](../legal/PRIVACY.md) and [../legal/TERMS.md](../legal/TERMS.md).
