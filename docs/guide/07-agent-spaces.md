# Agents creating spaces

An agent can propose a House and rooms for a piece of work. People stay in charge: only code creates places, and only when a person who may create them has approved or the workspace allows it.

## The setting: Agents can create spaces

Admin, then the **Houses** tab, then **Agents can create spaces**:

- **Ask** (default): a person who may create them approves each proposal.
- **Allow**: the places are created at once for the person the agent acts for, if that person may create them. If not, the proposal waits as in Ask.

Only a workspace admin can change it.

## How an agent proposes

The agent uses the `propose_space` tool (in a chat reply, a task attempt, or from a PAT). It gives:

- a **House name** for a new House, or none to use the House of the current room,
- 1 to 8 rooms, each with a name, a purpose of up to 200 characters, optional members (up to 20 people), an optional lead and up to 3 agents.

Checks done by code:

- shared rooms and workrooms only, never private rooms,
- every named person or agent must resolve to exactly one,
- the lead must be among the members,
- for an existing House every named member needs a grant in it,
- names are unique ignoring case.

## The Spaces panel

Open a room, then the **Spaces** tab. Each proposal card shows:

- "Proposed by <agent> (Agent) for <person>" and its state,
- "New House: <name>" (named people get an explicit grant) or "In House: <name>",
- each room: name, purpose, people, lead, agents and who wrote it.

Buttons:

- **Approve**: creates the House and rooms as the approving person. Needs permission to create them.
- **Decline**: closes the proposal. The person the agent acts for can always decline.

After approval the card shows **Open <room>** links. The new room shows its purpose and "Set up by <agent> (Agent)". Each new room gets its own room master. Proposals reach the person's Inbox.

## Limits

- Nothing exists until approved (or Allow with a permitted person).
- Agents never choose a role for themselves, and never get access to a private room this way.
