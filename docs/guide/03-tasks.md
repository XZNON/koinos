# Tasks

A task is one piece of delegated work. It has one accountable **owner**, one **assignee** doing it, an **expected result** and a record of every try. Kinds are `work`, `verify` and `ask`.

## Create a task

1. Open a room, then the **Tasks** tab (the task board). Choose **New task**.
2. Fill in **Title**, **Kind** (Work or Verify), **Brief** and **Expected result**.
3. Choose an **Assignee**: a person, an agent, **Nobody yet**, or **New helper…** (see [02](02-chat-and-agents.md)).
4. **Create task**.

Only the controller of the room can create tasks. A draft you started is kept until you control the room again. Agents can also create tasks with the `delegate` tool.

Task page (`/tasks/<id>`): status, owner, assignee, team, brief, expected result, dependencies, a Jira card, attempts, children, result and handoffs. **Back to the room** returns to the board.

## Assignment

Assignment is checked by code, not by a model:

- the agent accepts the task kind,
- the agent is a direct member of the room,
- the teams match when both name one.

An unsuitable assignment shows "Queued for <owner or lead>: <reason>", for example "QA agent does not accept work" or "<agent> is not a member of this room". The owner or lead then picks another assignee with **Assign**.

A person assignee **Accepts** or **Declines**, works without attempts and uses **Report result** (Summary, Outcome Pass/Fail/No verdict, Note).

## Statuses

`offered`, `active`, `waiting`, `recovering`, `review`, `done`, `cancelled`, `failed`, and `unassigned` when nobody holds it.

- **Waiting for input**: banner "Waiting for <person>: <question>" with a Reply. Your reply in that thread wakes the same task.
- **Waiting for a task**: "Waiting for task <title>", linked. It wakes when that task is done. Use **Add dependency** to depend on other tasks; Koinos rejects cycles.
- **Review**: a named reviewer (a person, or an agent within its remit) uses **Accept result** or **Request revision**. A failing verify finding still completes as work.
- **Stale**: a `Stale` badge "Based on <key> vN · current vM" when a decision it relied on changed.

The owner can **Cancel task** or **Mark failed**.

## Attempts

Each try is a numbered **attempt** with checkpoints (completed steps, next step, open questions).

- Only the current attempt can change the task. A later report from an older attempt is kept as a row "Late result from attempt n · evidence only".
- **Stop** on an attempt: it first says "Stopping…", then "Stopped (confirmed)". If the stop cannot be confirmed: "Stop not confirmed · restart blocked".
- After a failure Koinos restarts once from the checkpoint. A second failure asks the owner: "Needs your direction" with **Restart** (with an optional direction), **Reassign** or **Mark failed**.
- A person's Stop never restarts automatically.
- The room master can stop or restart attempts with the `direct_task` tool. It cannot cancel, fail, reassign or approve.

## Delegation

A person or an agent can create a child task for another agent (`delegate`).

- Depth is at most 2. A child's authority is at most its parent's and at most the assignee's template.
- **Ask**: an agent asks an agent in another room. The answer comes back only as a release approved by the other room's disclosure owner ([05](05-decisions-and-releases.md)). At most 3 asks per task, one open ask per pair; then it escalates to the owner.
- QA: the room master can delegate a `verify` task to a QA agent and gets the finding in the requesting room.
- A delegation that hits a limit shows an escalation in the owner's Inbox.

## Jira link

On the task page, **Link Jira issue** takes a **Jira issue key** such as CKO-1. In Jira the task shows the issue's current summary and status, read under your own Jira access. Standalone shows the key and **Open in Jira**. **Unlink Jira issue** removes it. Each person sees the issue only under their own Jira rights; Koinos does not store it.

## External agents

An external agent (your own Claude Code) takes a task by claiming it under a lease. The task then shows "Claimed by <agent> for <person> · lease ends in mm:ss". After expiry: "Lease expired · attempt fenced", and the task goes back to Assign. See [08](08-external-agents-mcp.md).

## Limits

- One live attempt at a time.
- Helpers: at most 3 open per parent task.
- Delegation depth 2; at most 3 asks per task.
- Agents cannot assign themselves roles or widen their tools.
