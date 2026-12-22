/**
 * Help text. Every sentence is taken from docs/spec (00 scope, 01 glossary, 10 UI); nothing here
 * describes a feature the spec does not. Static: no API calls.
 */
export type TopicGroup = 'start' | 'ideas' | 'guides';

export type Topic = {
  slug: string;
  group: TopicGroup;
  title: string;
  /** One line shown in search results. */
  summary: string;
  /** Short paragraphs. */
  body: readonly string[];
  /** Numbered steps (guides only). */
  steps?: readonly string[];
};

export const groupTitles: Record<TopicGroup, string> = {
  start: 'Start here',
  ideas: 'Key ideas',
  guides: 'Step-by-step guides',
};

/** The strip on the overview: House, rooms, chat with agents, tasks, drafts, approval, Jira. */
export const flowStrip: readonly { label: string; topic: string }[] = [
  { label: 'House', topic: 'house' },
  { label: 'Rooms', topic: 'rooms' },
  { label: 'Chat with agents', topic: 'agents' },
  { label: 'Tasks', topic: 'tasks' },
  { label: 'Drafts', topic: 'drafts' },
  { label: 'Approval', topic: 'holds-approvals' },
  { label: 'Send to Jira', topic: 'drafts' },
];

export const topics: readonly Topic[] = [
  {
    slug: 'overview',
    group: 'start',
    title: 'What Koinos is',
    summary: 'People and agents working together in shared rooms.',
    body: [
      'In short: Koinos is a shared workspace where people and AI agents work together in rooms, and nothing is sent to Jira until a person approves it.',
      'Koinos is a multiplayer workspace where people and agents work together in shared rooms. A room is the session: its history, tasks, drafts and control all live there.',
      'Work moves along one path. A House holds rooms; in a room you chat with people and agents; delegated work becomes tasks; an agent or a person writes a draft; a publisher approves the exact draft; and the approved draft is sent to Jira.',
      'Koinos works without any connector. Jira is the first connector, and a Jira issue can be linked to a task.',
      'Agents propose; the system checks who may do what. Agent-authored content is labelled "Agent" everywhere it appears.',
    ],
  },
  {
    slug: 'sign-in',
    group: 'start',
    title: 'Sign in to Koinos',
    summary: 'Sign in with your email and password; show the password to check it.',
    body: [
      'In short: Sign in with the email and password of your Koinos account on the "Sign in to Koinos" page.',
      'Type your email and password and choose Sign in. Choose Show password at the right of the password box to check what you typed; it then reads Mask password. After you sign in you arrive in your Home.',
      'You get an account from an invitation link sent by a workspace admin. If you forgot your password, ask an admin for a reset link.',
    ],
  },
  {
    slug: 'house',
    group: 'ideas',
    title: 'House',
    summary: 'A project or group with members, rooms, decisions and an agent roster.',
    body: [
      'In short: A House is a project or a group of people, with its rooms, shared decisions and agents under one roof.',
      'A House is a project or group: members with grants, rooms, shared decisions and an agent roster.',
      'A full grant covers every non-private room of the House, including rooms created later. An explicit grant covers only the rooms the person is named in.',
      'Your Home is different: it is your own private room with your personal agent, and nothing flows into or out of it without you.',
    ],
  },
  {
    slug: 'rooms',
    group: 'ideas',
    title: 'Rooms, workrooms and private rooms',
    summary: 'A multiplayer conversation; the room is the session.',
    body: [
      'In short: A room is a shared conversation where people and agents work on something together, and the tabs beside it hold its tasks, drafts and decisions.',
      'A room is a multiplayer conversation with a room master, an agent that coordinates it. Its panel tabs are tasks, drafts, decisions, releases, members and audit.',
      'A workroom is a room created for one large task with selected participants. A private room is open only to named members and selected agents, and a full grant never covers it.',
      "Each member has an access mode: direct (read and participate) or ask only (may ask the room's agent and reads only releases). Room roles set per-room authority: publisher, editor, backup reviewer, disclosure owner, decision authority and override stale.",
      'A room you may not read looks exactly like one that does not exist: "Not found or no access".',
    ],
  },
  {
    slug: 'agents',
    group: 'ideas',
    title: 'Agents and @mentions',
    summary: 'Address up to 3 agents per message; unaddressed messages activate none.',
    body: [
      'In short: An agent is an AI helper in a room; it answers only when you address it, with an @mention, a reply or the agent picker.',
      'You address an agent with an @mention, by replying to its message or by selecting it in the composer, up to 3 agents per message. A message that addresses nobody activates no agent in a shared room.',
      'Each addressed agent gets its own reply request, answered in arrival order. The answer attaches to the message that asked, with "Answer to <requester>".',
      'People each have their own solid colour, and agents have a colour with a bold pattern (stripes, dots, grid or crosshatch) on their avatar and name, so you can tell them apart; the Agent label always says which is which.',
      'The room master coordinates the room. People can add Worker and Reviewer agents with a name and a duty; a helper is an agent made for one task and shown as "<name> · helper by <creator>".',
      'Why? on an agent message lists the sources the agent used that you may see, and "N sources not shown" for the rest.',
    ],
  },
  {
    slug: 'agent-roles',
    group: 'ideas',
    title: 'Agent roles, helpers and tools',
    summary:
      'Agents people create from a Worker or Reviewer template, and helpers made for one task.',
    body: [
      'In short: an agent role is an AI helper you set up with a name and a job, and a helper is a temporary one that exists only for a single task.',
      'People create an agent role from the Worker or Reviewer template: a name, what it is for (its duty), the tools it may use, the kinds of task it accepts, a model route and an optional team. The room lead adds agents to a room, and a House admin adds agents to a House and to its rooms. The tools and task kinds can only be narrowed from the template, never widened. The duty is shown exactly as its creator wrote it. Saving an edit makes a new version; runs that already started keep the old one. Retiring an agent removes it from every room.',
      'A tool is something an agent may do, such as read, reply, save a draft, delegate a task or report a result. The Advanced section of the agent form lists each tool with a plain name and its identifier. The model route names which configured model answers for the agent; people choose among the routes the install offers. A team is optional: a task that names a team goes only to agents with that team or no team.',
      'A helper is made together with a delegated task: the person or agent creating the task gives only a name and what the helper should do, and Koinos sets everything else. It joins the task room only while the task is open, then is retired, and is shown as "<name> · helper by <creator>". A helper adds no authority: its tools come from the agent that made it and from the template, never more. It can only be assigned its own task, and messages cannot address it. To create one, choose "New helper…" in the assignee list of a new task; it is not offered in a Home.',
    ],
  },
  {
    slug: 'reply-chips',
    group: 'ideas',
    title: 'Reply chips',
    summary: 'The status of each agent you asked.',
    body: [
      'In short: A small status label under your message shows what each agent you asked is doing.',
      'A chip under your message shows where each addressed agent stands: Queued (with its position), Answering…, Answered (links to the answer), Declined, Failed or Cancelled.',
      'Paused chips say why: "Agent unavailable, retrying", "Paused · daily limit · resumes tomorrow" or "Paused: model access off". You can cancel your own request while it is queued, and a failed one offers Retry.',
      'Independent questions keep their own chips; one waiting does not hold the others.',
    ],
  },
  {
    slug: 'tasks',
    group: 'ideas',
    title: 'Tasks and attempts',
    summary: 'Delegated work with one owner, one assignee and numbered attempts.',
    body: [
      'In short: A task is one piece of work given to one person or agent, with a named owner, an expected result and a record of every try.',
      'A task is the unit of delegated work: one accountable owner, one assignee doing it and one live attempt at a time. Kinds are work, verify and ask. A task can link a Jira issue. In Jira the task shows the current summary and status of the linked issue; in the standalone app it shows the issue key and Open in Jira only.',
      'Assignment is checked by code: the agent must accept the task kind and be a direct member of the room, and teams must match when both name one. An unsuitable assignment shows "Queued for <owner/lead>: <reason>".',
      'Each try at a task is a numbered attempt with checkpoints. Only the current attempt may change the task; a late result from an older attempt is kept as "Late result · evidence only". A stop is confirmed before a restart.',
      'A task can wait for input or for another task, and the reply it waits for wakes the same task. An external agent claims a task under a renewable lease; when the lease expires the attempt is fenced and the task can be reassigned.',
    ],
  },
  {
    slug: 'drafts',
    group: 'ideas',
    title: 'Drafts and the send card',
    summary: 'Markdown drafts with guarded revisions and one card per send.',
    body: [
      'In short: A draft is a document that people and agents write together before anything goes to Jira.',
      'A draft is a Markdown artifact with revisions. People edit it and agents save revisions; a save names the revision it is based on, so nobody overwrites newer work.',
      'The send card is the one place a send is handled. It shows the target Jira issue, who can see the result, the revision it points to, its holds, its approval and only the buttons you may use.',
      'After Confirm, the card says Sending… and then Posted, Failed or Not sent. If Koinos cannot tell whether Jira applied a send, a red bar stays on every screen for the publisher with Check again (Check in Jira in the standalone app) and Send again; Koinos never resends by itself.',
    ],
  },
  {
    slug: 'holds-approvals',
    group: 'ideas',
    title: 'Holds and approvals',
    summary: 'A publisher approves the exact revision, target and audience.',
    body: [
      'In short: A send to Jira waits until a room member with the publisher role approves the exact text, and a hold can pause it until a problem is cleared.',
      'A publisher approves the exact revision, target and audience of one send. Any change retires the approval; retired approvals stay in the card history with their reason.',
      'A hold blocks a send. An editorial hold is cleared by the person who placed it with Mark ready, or by a backup reviewer with a reason. A clearance hold waits for the disclosure owner of the source room. A stale hold appears when the draft is based on a decision that is no longer current.',
      "Approve is disabled while any hold is active, with the reason shown. Content that cites a release needs its disclosure owner's clearance before an external send.",
    ],
  },
  {
    slug: 'decisions',
    group: 'ideas',
    title: 'Decisions',
    summary: 'Keyed, versioned statements approved by the decision authority.',
    body: [
      'In short: A decision is a short statement the room agrees on, and work that relied on an older version is flagged when a new one is approved.',
      'A decision is a keyed, scoped, versioned statement. A message can be recorded with Record decision, and an agent can propose one; the member with the decision authority role approves it against the current head.',
      'When a new version is approved, drafts and tasks based on the old one are marked Stale and pending sends are held. Koinos may add an advisory note to a draft or plan it judges to conflict with an approved decision: "May conflict with <decision key> vN". The note is advice only and never changes a state.',
      'A "Record?" button on a message offers to record it as a decision when it looks like one. It never records by itself.',
    ],
  },
  {
    slug: 'releases',
    group: 'ideas',
    title: 'Releases',
    summary: 'Exact text released from one room to another by its disclosure owner.',
    body: [
      'In short: A release is how one room shares an exact piece of text with another room; it only happens when the room member with the disclosure owner role in the source room approves.',
      "A release is exact text sent from a source room to an audience room, and only the source room's disclosure owner can approve it. Nothing is released automatically, and the asking room sees nothing of the answer until it is released.",
      'A released answer shows "Released from <source room> by <disclosure owner>". If the decision behind it is superseded, it shows "Source updated · re-release pending".',
      "Agents only use sources every member of the answer's audience may read, or a release that covers that audience.",
    ],
  },
  {
    slug: 'activity',
    group: 'ideas',
    title: 'The Activity row in chat',
    summary: 'Control and agent report lines fold into one closed button under the chat.',
    body: [
      'In short: The Activity row is one closed button at the bottom of a room chat that holds the status lines, so the conversation stays easy to read.',
      'Lines about control (offers, leases, returns) and about agent reports are not mixed into the conversation. They fold into one button at the bottom of the chat, labelled "Activity · N" with the number of lines and the time of the newest one.',
      'Choose the button to open the list; each line shows its time, and a line that points to something is a link. Choose it again to close the list. The row stays closed unless you opened it, and your choice is remembered for that room until you close the browser tab.',
      'Messages from people and agents always stay in the conversation itself.',
    ],
  },
  {
    slug: 'agent-spaces',
    group: 'ideas',
    title: 'Agents creating spaces',
    summary: 'An agent proposes a House and rooms; a person approves, or the workspace allows it.',
    body: [
      'In short: An agent can propose a new House and rooms for work, and a person approves them unless the workspace lets agents create them directly.',
      'An agent always acts for a person. It can propose a House and rooms with a name, a purpose, people, a lead and agents for each room. A proposal creates nothing by itself.',
      'The workspace setting "Agents can create spaces" has two choices. Ask: a person who may create them approves each proposal. Allow: the rooms are created at once for the person the agent acts for, if that person may create them; otherwise the proposal waits for approval. Admins change it in Admin, on the Houses tab.',
      'A proposal appears in the Spaces panel of the room where the agent made it. It reads "Proposed by <agent> (Agent) for <person>", shows each room, and has Approve and Decline buttons for people who may decide. After approval, Open <room> links to each new room. The same room also shows a line in its Activity row, and the inbox gets a row that opens the Spaces panel.',
      'A new room made this way shows its purpose with "Set up by <agent> (Agent)" under the room title. A new House gives the named people an explicit grant, so only they can open its rooms.',
    ],
  },
  {
    slug: 'workspace-layout',
    group: 'ideas',
    title: 'Workspace layout and focus mode',
    summary: 'Navigation, chat and panels; hide the panels to focus on the chat.',
    body: [
      'In short: The workspace shows navigation on the left, the chat in the middle and the room panels at the side, and you can hide the panels to focus on the chat.',
      'The left navigation lists Home and Inbox under "Workspace", then your Houses with their rooms, and Help, Settings and Admin at the bottom. A private room shows as "Private · <name>", and a room you may only ask shows "(ask only)".',
      'In a room, the button at the top of the chat reads "Focus on chat" while the panels are shown. Choose it to hide the panels and give the chat the whole width; it then reads "Show panels". On a small screen the panels open on demand with "Show panels".',
    ],
  },
  {
    slug: 'control',
    group: 'ideas',
    title: 'Control and handoffs',
    summary: 'Who may steer the agents now, and how to hand it over.',
    body: [
      'In short: Control is who may give instructions to the agents right now, and you can lend it for a while or hand it over for good.',
      'The controller is whoever may issue instructions in a room or task now: the owner, or the holder of an active control lease. Non-controllers can still ask; agents answer them read-only.',
      'A control lease is temporary: it is offered, accepted, returned, revoked or expires, and it never touches approvals. A full transfer permanently changes the room lead or task owner at a safe checkpoint, when no attempt is live and no send is dispatching.',
      'After a full transfer, every pending send needs a fresh approval: its card says "Approval retired · transfer · needs fresh approval".',
      'The recipient of an offer gets a notification and a Handoff offer screen that shows only what they may already access.',
    ],
  },
  {
    slug: 'inbox',
    group: 'ideas',
    title: 'Inbox priorities',
    summary: 'Durable notifications P0 to P3; P0 stays pinned.',
    body: [
      'In short: The inbox lists the things waiting for you, most urgent first.',
      'The inbox holds durable notifications with priorities P0 to P3, ordered by priority and then time. P0 is pinned.',
      'An item shows only the kind of subject and the room name, never content. Opening an item checks your access again.',
      'The bell in the header shows your unread count and a red P0 count.',
    ],
  },
  {
    slug: 'tokens',
    group: 'ideas',
    title: 'Personal access tokens and external agents',
    summary: 'Bring your own MCP client such as Claude Code.',
    body: [
      'In short: A personal access token lets your own AI tool, such as Claude Code, join Koinos and act for you.',
      'A personal access token lets your own MCP client, such as Claude Code, Codex or Cursor, join as an external agent acting for you. It sees only what you may see.',
      'You create tokens in Settings. The token and its MCP configuration are shown once; revoke a token there when you no longer need it.',
      'An external agent claims tasks under a renewable lease. A task it holds shows "Claimed by <agent> for <person> · lease ends in mm:ss".',
    ],
  },
  {
    slug: 'demo',
    group: 'ideas',
    title: 'Demo mode',
    summary: 'A labelled demo workspace with simulated personas.',
    body: [
      'In short: Demo mode is a practice workspace where you can act as labelled, simulated people; only your real account can write to Jira.',
      'In a demo workspace an admin can switch between labelled personas such as "Ben · Simulated". An amber bar on every screen says who you are acting as; while you act as a persona, sending to Jira is off, and only your real account\'s confirmed sends post a real comment.',
      'A "Demo workspace" badge stays in the header for everyone in the workspace. Demo mode exists only in a workspace the install has flagged for it.',
    ],
  },
  {
    slug: 'guide-ask-an-agent',
    group: 'guides',
    title: 'Ask an agent',
    summary: 'Get an answer from an agent in a room.',
    body: [
      'In short: Address an agent in a room and its answer appears under your question.',
      'An agent answers only when you address it.',
    ],
    steps: [
      'Open a room from the left navigation.',
      "In the composer, type @ and the agent's name, or use the agent picker (up to 3 agents). In your Home, your personal agent answers.",
      'Send the message. A chip appears under it for each agent: Queued, then Answering….',
      'Read the answer under your question. Choose Why? to see the sources the agent used.',
    ],
  },
  {
    slug: 'guide-create-a-task',
    group: 'guides',
    title: 'Create and assign a task',
    summary: 'Delegate work and see whether the assignee is suitable.',
    body: [
      "In short: Give a piece of work to a person or an agent from the room's tasks tab.",
      "Tasks live on the room's task board.",
    ],
    steps: [
      'Open the room and choose the tasks tab.',
      'Create a task with an expected result. Optionally link a Jira issue; in Jira its summary and status show on the task, in the standalone app only the issue key and Open in Jira.',
      'Assign it to a person or an agent. If the agent does not accept the task kind or is not a member of the room, the task shows "Queued for <owner/lead>: <reason>".',
      'Open the task page to follow its attempts, waiting banners and result. A person assignee accepts and reports the result there.',
    ],
  },
  {
    slug: 'guide-review-and-send',
    group: 'guides',
    title: 'Review and send a draft to Jira',
    summary: 'From a draft to a posted Jira comment.',
    body: [
      'In short: Write a draft, clear any holds, get approval from a member with the publisher role and confirm the send to Jira.',
      'Only a publisher can approve and confirm a send.',
    ],
    steps: [
      'Open the draft from the drafts tab and read the head revision. Edit and save a revision if needed.',
      'Look at the send card: the target issue, who can see the result, the revision and any holds. Clear or resolve each hold.',
      'A publisher chooses Approve revision N. Any later change retires the approval.',
      'Confirm the send. In Jira the card calls Confirm send; in the standalone app it shows Confirm in Jira, which opens the Koinos page in Jira.',
      'The card ends at "Posted · open in Jira". If the outcome is unknown, use Check again (Check in Jira in the standalone app). Send again repeats a duplicate warning and needs a new approval; Koinos never resends by itself.',
    ],
  },
  {
    slug: 'guide-hand-over-control',
    group: 'guides',
    title: 'Hand over control',
    summary: 'Lend or transfer a room or task.',
    body: [
      "In short: Let another person steer the room's agents for a while, or hand the room over for good.",
      'Offer control… appears only when you may offer control of that room or task.',
    ],
    steps: [
      'In the control bar of the room or task, choose Offer control….',
      'Choose a lease (temporary) or a transfer (permanent) and the recipient.',
      'The recipient opens the Handoff offer from their notification and accepts or declines. A transfer waits until running work has stopped.',
      'With a lease, the holder chooses Return when done, or you can take it back. After a transfer, pending sends need a fresh approval.',
    ],
  },
  {
    slug: 'guide-connect-claude-code',
    group: 'guides',
    title: 'Connect Claude Code with a token',
    summary: 'Use your own MCP client as an external agent.',
    body: [
      'In short: Create a token in Settings and your own Claude Code can work in Koinos as an agent acting for you.',
      'Your client sees only what you may see.',
    ],
    steps: [
      'Open Settings and create a personal access token.',
      'Copy the token and the configuration shown. They are shown once; if you lose them, create a new token.',
      'Add the Koinos MCP server to Claude Code with the claude mcp add line shown, or put the .mcp.json block in your project.',
      'Your external agent claims tasks under a renewable lease. A task it holds shows who claimed it and when the lease ends.',
      'To stop access, revoke the token in Settings.',
    ],
  },
  {
    slug: 'guide-approve-agent-spaces',
    group: 'guides',
    title: 'Approve or decline a space an agent proposed',
    summary: 'Review the rooms an agent wants to create.',
    body: [
      'In short: Open the Spaces panel, read what the agent proposes and choose Approve or Decline.',
      'Only a person who may create Houses and rooms can decide. Nothing exists until you approve.',
    ],
    steps: [
      'Open the inbox row about the proposal, or open the room and choose the Spaces panel.',
      'Read the proposal: the House, and for each room its name, purpose, people, lead and agents.',
      'Choose Approve to create the rooms, or Decline to refuse them. The proposal then shows its new state.',
      'After an approval, choose Open <room> to go to each new room. Its purpose line says "Set up by <agent> (Agent)".',
    ],
  },
  {
    slug: 'guide-agent-spaces-setting',
    group: 'guides',
    title: 'Choose whether agents can create spaces',
    summary: 'Set Ask or Allow for the whole workspace.',
    body: [
      'In short: An admin chooses in Admin whether agents need approval to create Houses and rooms.',
      'The setting applies to the whole workspace.',
    ],
    steps: [
      'Open Admin and choose the Houses tab.',
      'Find "Agents can create spaces".',
      'Choose Ask so that a person approves each proposal, or Allow so that the rooms are created at once for the person the agent acts for, if they may create them.',
      'The choice saves when you select it. If it cannot be saved, a message says "Could not save the setting."',
    ],
  },
];

export function topicBySlug(slug: string | undefined): Topic | undefined {
  return topics.find((topic) => topic.slug === slug);
}
