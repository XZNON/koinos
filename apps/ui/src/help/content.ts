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
      'Koinos is a multiplayer workspace where people and agents work together in shared rooms. A room is the session: its history, tasks, drafts and control all live there.',
      'Work moves along one path. A House holds rooms; in a room you chat with people and agents; delegated work becomes tasks; an agent or a person writes a draft; a publisher approves the exact draft; and the approved draft is sent to Jira.',
      'Koinos works without any connector. Jira is the first connector, and a Jira issue can be linked to a task.',
      'Agents propose; the system checks who may do what. Agent-authored content is labelled "Agent" everywhere it appears.',
    ],
  },
  {
    slug: 'house',
    group: 'ideas',
    title: 'House',
    summary: 'A project or group with members, rooms, decisions and an agent roster.',
    body: [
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
      'You address an agent with an @mention, by replying to its message or by selecting it in the composer, up to 3 agents per message. A message that addresses nobody activates no agent in a shared room.',
      'Each addressed agent gets its own reply request, answered in arrival order. The answer attaches to the message that asked, with "Answer to <requester>".',
      'The room master coordinates the room. People can add Worker and Reviewer agents with a name and a duty; a helper is an agent made for one task and shown as "<name> · helper by <creator>".',
      'Why? on an agent message lists the sources the agent used that you may see, and "N sources not shown" for the rest.',
    ],
  },
  {
    slug: 'reply-chips',
    group: 'ideas',
    title: 'Reply chips',
    summary: 'The status of each agent you asked.',
    body: [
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
      "A release is exact text sent from a source room to an audience room, and only the source room's disclosure owner can approve it. Nothing is released automatically, and the asking room sees nothing of the answer until it is released.",
      'A released answer shows "Released from <source room> by <disclosure owner>". If the decision behind it is superseded, it shows "Source updated · re-release pending".',
      "Agents only use sources every member of the answer's audience may read, or a release that covers that audience.",
    ],
  },
  {
    slug: 'control',
    group: 'ideas',
    title: 'Control and handoffs',
    summary: 'Who may steer the agents now, and how to hand it over.',
    body: [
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
      'In a demo workspace an admin can switch between labelled personas such as "Ben · Simulated". An amber bar on every screen says who you are acting as and that sending to Jira is off.',
      'A "Demo workspace" badge stays in the header for everyone in the workspace. Demo mode exists only in a workspace the install has flagged for it.',
    ],
  },
  {
    slug: 'guide-ask-an-agent',
    group: 'guides',
    title: 'Ask an agent',
    summary: 'Get an answer from an agent in a room.',
    body: ['An agent answers only when you address it.'],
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
    body: ["Tasks live on the room's task board."],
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
    body: ['Only a publisher can approve and confirm a send.'],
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
    body: ['Offer control… appears only when you may offer control of that room or task.'],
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
    body: ['Your client sees only what you may see.'],
    steps: [
      'Open Settings and create a personal access token.',
      'Copy the token and the configuration shown. They are shown once; if you lose them, create a new token.',
      'Add the Koinos MCP server to Claude Code with the claude mcp add line shown, or put the .mcp.json block in your project.',
      'Your external agent claims tasks under a renewable lease. A task it holds shows who claimed it and when the lease ends.',
      'To stop access, revoke the token in Settings.',
    ],
  },
];

export function topicBySlug(slug: string | undefined): Topic | undefined {
  return topics.find((topic) => topic.slug === slug);
}
