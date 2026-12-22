# Getting started

## Workspace

A workspace is one tenant. In Jira, one workspace belongs to one Jira site install and is named after the site host. Everything is scoped to a workspace.

- The first real person to open Koinos in a Jira install becomes the workspace admin. Every later person gets an account and a Home automatically and is not an admin.
- A person who is in more than one workspace (standalone only) switches workspace from the workspace switcher in the header.

## Home

Home is your own private room with your personal agent. Nothing flows into or out of it unless you move it.

- Open it from the left navigation: **Home**. It is also where you land after sign-in.
- Type a message and send it. Your personal agent answers.
- "About room" lets a Home thread point at a room you can read, so the agent can use that room's content for you. The answer stays in your Home.
- Home also shows panels: **Inbox** (top items), **My tasks**, **Open handoff offers** and **Places**. On a small screen they sit behind a "Show panels" toggle.
- A Welcome card at the top has **Start the tour** and **Hide welcome**.

Limits: Home is never shared. Agents in Home write only to Home. There are no helpers in Home.

## Houses

A House is a project or group. It has members with grants, rooms, shared decisions and an agent roster.

- A **full** grant covers every non-private room of the House, including rooms made later.
- An **explicit** grant covers only the rooms the person is named in.
- A **House admin** can manage grants and add agents to the House.
- Open a House from the left navigation, or from Admin, Houses. The House screen lists its rooms (as tiles), shared decisions, the agent roster, and for House admins the members and grants and an **Invite a member** form.

To make a room: on the House screen use **Room name**, tick **Private room** if you want one, then **Create room**. Any person with a grant can create a room. Only a full grant (or a House admin) can create a shared room; an explicit grant creates private rooms.

## Rooms

A room is a multiplayer conversation. It is the session: its history, tasks, drafts and control all live there.

Kinds:

- **Room**: shared. Everyone with a full grant in the House can read it.
- **Private room**: only named members and selected agents. A full grant never covers it. It shows as "Private" with a lock in the navigation.
- **Workroom**: a room created for one large task with selected participants.

Every room has a **room master**, an agent that coordinates the room. It is created with the room.

Each member has an access mode:

- **Direct**: read and take part.
- **Ask only**: may ask the room's agent, and reads only releases. The room shows as "(ask only)" in the navigation and is not opened.

Room roles (set by the room lead, Members panel, **Edit roles**): Publisher, Editor, Backup reviewer, Disclosure owner, Decision authority, Override stale. They are explained in the other guides.

A room you may not read looks exactly like one that does not exist: "Not found or no access".

### The room screen

The room has the chat on the left and a side panel on the right. The panel tabs are **Tasks**, **Drafts**, **Decisions**, **Releases**, **Members**, **Audit** and **Spaces**. The tab is kept in the address as `?panel=`.

- **Focus mode.** The panel-toggle button at the top right of the chat reads "Focus on chat" and hides the side panel so the chat fills the screen. It then reads "Show panels". On a small screen the panel covers the chat and has a "Back to chat" link.
- The header shows the control bar (who is in control, see [06](06-control-and-inbox.md)).
- A room with a purpose (set when an agent proposed it) shows the purpose and "Set up by <person> (Agent)".
- **Audit** lists every event with time, kind, actor and real person. You can filter by kind.

## Navigation

The left navigation lists **Home**, **Inbox**, each House with the rooms you can open, then **Help**, **Settings** and, for admins, **Admin**. Below 1024 px it is a drawer opened from the header menu button.

The header holds the workspace name and switcher, a "Demo workspace" badge when it applies, the persona switcher in demo mode, a theme button (light or dark; Settings, Appearance also offers System) and the inbox bell with your unread count and a red P0 count.

### Quick jump

Press Ctrl+K (Cmd+K on Mac) or use the **Jump to** button in the header. Type a part of a room, House or page name ("Find a room, house or page…"), use Up and Down, then Enter. Escape or **Exit search** closes it. It lists only places you can open.

## Help and the tour

- **Help** (left navigation) has an overview, key ideas, step-by-step guides, a glossary and search. It is static text.
- **Start the tour** (Help page or the Home welcome card) runs 8 short steps in a small card at the bottom right: Home, Houses and rooms, ask an agent, room panels, the task board, approval before Jira, notifications, Help. Use Previous step, Next step or Skip tour. It never blocks a click.
- A small info button next to a screen title opens a short explanation with a "Learn more" link.

## Light and dark

Settings, Appearance: System, Light or Dark. The choice is kept in your browser.
