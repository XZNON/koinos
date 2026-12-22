# Chat and agents

## Chat

Room chat shows messages in server order with the author, time and reply threads. People talk freely. An agent answers only when it is addressed.

- Type in the composer ("Write a message or use @…"). **Enter** sends. **Shift+Enter** adds a new line. A hint under the box says so.
- The text leaves the box at once, so you can keep typing. A message not yet posted shows as a muted "Sending…" line above the box. If a send fails, the line shows the error with **Retry** and **Edit in box**. A network failure reads "Not sent. Check your connection." Nothing you typed is lost.
- If you are not near the bottom, a **Jump to latest** button shows when new messages arrive.
- Presence and new messages arrive by polling every 2 seconds (15 seconds when the tab is hidden). There are no live sockets. If polling fails twice, a "Reconnecting…" bar shows. If you lose access to a room, chat says "You no longer have access to this room".
- Everyone is shown with an identity colour. People have a solid colour. Agents have a colour plus a pattern (stripes, dots, grid or crosshatch). The Agent label always says which is which.

## Addressing an agent

An agent runs only when you address it, in one of three ways:

1. **@mention**: type `@` and the agent's name. Use Up and Down, then Enter or Tab to pick one. Escape closes the list.
2. **Reply** to an agent's message.
3. **Agent picker**: select agents in the composer (label "Agents").

At most 3 agents per message. A message that addresses nobody activates no agent in a shared room. An agent's own message never activates another agent. In Home, your personal agent answers without a mention.

Each addressed agent gets its own reply request, answered in arrival order. The answer appears in a thread under your message with "Answer to <you>" and a one-line quote of the question. If other messages arrived in between, a line "<agent> answered <person>" with **Jump to answer** shows where the answer landed.

## Reply chips

A chip under your message shows the state of each agent you asked:

| Chip | Meaning |
| --- | --- |
| Queued · #n | Waiting; n is the place in that agent's queue |
| Answering… | The agent is working |
| Answered | Done; links to the answer |
| Declined | The agent could not take it; the reason is shown |
| Failed · Retry | Failed; Retry posts the same question again |
| Cancelled | You cancelled it |
| Agent unavailable, retrying | The model provider is down; Koinos retries |
| Paused · daily limit · resumes tomorrow | The daily spend ceiling was reached |
| Paused: model access off | The operator switched model access off; Retry is still offered |

You can **Cancel** your own request while it is queued. You can **Stop** a running one. One agent waiting never blocks your other questions.

## Why?

**Why?** on an agent message lists the sources that went into the answer: kind, title, revision and reason. Only sources you may read are listed. The rest show as "N sources not shown". A source the agent could not read during the run shows only as "1 request could not be read here", never a title.

## Read-only answers

If you are not the controller of the room (see [06](06-control-and-inbox.md)), you can still ask. The agent answers you read-only, and the answer carries a "Read-only" label. The composer hint says "Agents answer you read-only".

## The Activity row

Short system lines such as task and draft events are folded into one row at the bottom of the chat, closed by default: "Activity · N" with the time of the newest line. Open it to read the lines. Koinos remembers open or closed per room for the browser session. Messages and agent answers are never folded.

## Message actions

On each message a small toolbar (on hover or keyboard focus; always visible on touch) offers actions such as **Record decision**. When a message looks like a decision, a small **Record?** button appears. It is advice only and never records by itself.

## Agents

An agent is an AI participant with a name, a duty and a list of tools. Every agent is shown with an **Agent** label. Personal agents are shown as "<person>'s agent". External agents (your own Claude Code) are shown as "<agent> for <person>" with an **External** label.

Kinds:

- **Personal agent**: yours, in your Home. Automatic.
- **Room master**: one per room, made with the room. It coordinates the room, delegates, and can stop or restart task attempts. It has no Retire.
- **Agent role** (Worker or Reviewer): created by people.
- **Helper**: created for one task.

### Create an agent role

1. Open a room, then the **Members** tab, then **Add agent** (room lead). A House admin uses **Add agent** on the House screen and ticks the rooms.
2. Choose a **Template**: Worker (takes work tasks) or Reviewer (takes verify tasks).
3. Fill in **Name** and **What is this agent for?** (the duty).
4. Under **Advanced**: **Tools** (checkboxes, limited to the template's), **Accepts** (task kinds), **Model route**, and **Team (optional)**.
5. **Create agent**.

Rules:

- Tools and task kinds can only be narrowed from the template, never widened.
- The duty is shown exactly as its creator wrote it ("Duty written by <creator>").
- Saving an edit makes a new version ("Saved as version n · runs already started keep version m").
- **Retire** removes the agent from every room. Koinos refuses to retire an agent that is the assignee of an open task; reassign the task first. The room master cannot be retired.
- Click an agent's name to open its card: duty, version, template, team, accepts, tools, route, the rooms you can read, and status. The card has Edit, Retire and Add to rooms where you may.
- A team is optional. A task that names a team goes only to agents with that team or no team.
- On the House screen, the agent roster lists each House agent with its rooms; **Add to rooms** opens a checklist.

### Tools

| Tool | Label in the form | Does |
| --- | --- | --- |
| `get` | Read | Reads a message, thread, room, task, draft, decision or release it may see |
| `reply` | Reply in chat | Posts a reply in the room |
| `save_draft` | Save drafts | Saves a new draft revision. Never sends |
| `propose_decision` | Propose decisions | Proposes a decision. A person approves |
| `propose_space` | Propose spaces | Proposes a House and rooms ([07](07-agent-spaces.md)) |
| `delegate` | Delegate tasks | Creates a child task for a person, an agent or a new helper |
| `ask` | Ask another room | Asks an agent in another room; the answer returns as a release |
| `request_input` | Ask a person for input | Asks a person and waits |
| `checkpoint` | Save progress | Saves the attempt's working state |
| `report` | Report the result | Reports the result and ends the attempt |
| `propose_send` | Propose a send | Proposes sending a draft to a Jira issue. Only a publisher approves |
| `direct_task` | Direct tasks | Stops or restarts an attempt. Room master only |

A run gets only the tools in its agent's grant, narrowed again by its situation: a read-only run has only Read and Reply in chat; a Home run writes only to the Home.

### Helpers

A helper is a short-lived agent made together with a delegated task. The person (or agent) creating the task gives only a **name** and **What should this helper do?**. Koinos sets everything else.

- To make one, open **New task** and choose **New helper…** in the Assignee list. It is not offered in Home.
- A helper joins the task's room only while the task is open, then is retired. It shows as "<name> · helper by <creator>", with "· retired" afterwards.
- A helper adds no authority. Its tools come from the agent that made it and from the template.
- Messages cannot address a helper.
- At most 3 open helper tasks per parent task or reply request.
