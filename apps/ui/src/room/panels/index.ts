import {
  CheckSquare,
  FileText,
  Gavel,
  LayoutGrid,
  Send,
  ScrollText,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { Audit } from './Audit.js';
import { Decisions } from './Decisions.js';
import { Drafts } from './Drafts.js';
import { Members } from './Members.js';
import { Releases } from './Releases.js';
import { Spaces } from './Spaces.js';
import { Tasks } from './Tasks.js';

/** A side panel of the room screen, selected by `?panel=<id>` (10 §2). */
export interface RoomPanel {
  id: string;
  title: string;
  icon: LucideIcon;
  component: ComponentType<{ roomId: string }>;
  /** The info tip beside the panel title. `screen` avoids the reserved words (apps/ui/README.md). */
  info?: { screen: string; topic: string; text: string };
}

// Tab order of 10 §2: tasks, drafts, decisions, releases, members, audit. Each slice adds its own panel line.
export const ROOM_PANELS: readonly RoomPanel[] = [
  {
    id: 'tasks',
    title: 'Tasks',
    icon: CheckSquare,
    component: Tasks,
    info: {
      screen: 'delegated work',
      topic: 'tasks',
      text: 'A task is delegated work with one owner, one assignee and numbered attempts. Only the current attempt can change a task; a late result is kept as evidence only.',
    },
  },
  {
    id: 'drafts',
    title: 'Drafts',
    icon: FileText,
    component: Drafts,
    info: {
      screen: 'drafts',
      topic: 'drafts',
      text: 'A draft is a Markdown document with revisions. Its send card shows the target, holds and approval; nothing goes to Jira until a publisher approves the exact revision.',
    },
  },
  {
    id: 'decisions',
    title: 'Decisions',
    icon: Gavel,
    component: Decisions,
    info: {
      screen: 'decisions',
      topic: 'decisions',
      text: 'A decision is a keyed, versioned statement approved by the decision authority. When a new version is approved, work based on the old one is marked Stale.',
    },
  },
  {
    id: 'releases',
    title: 'Releases',
    icon: Send,
    component: Releases,
    info: {
      screen: 'shared context',
      topic: 'releases',
      text: "A release is exact text shared from one room to another, and only the source room's disclosure owner can approve it. Nothing is shared automatically.",
    },
  },
  {
    id: 'members',
    title: 'Members',
    icon: Users,
    component: Members,
    info: {
      screen: 'the members list',
      topic: 'rooms',
      text: "Each member has an access mode: direct members read and take part, ask-only members may ask the room's agent and read only releases. Room roles set who can publish, review, clear disclosure and decide.",
    },
  },
  {
    id: 'audit',
    title: 'Audit',
    icon: ScrollText,
    component: Audit,
    info: {
      screen: 'the audit trail',
      topic: 'rooms',
      text: 'The audit trail lists what happened in this room, in order, to people who may read it. It only shows what you are allowed to see.',
    },
  },
  {
    id: 'spaces',
    title: 'Spaces',
    icon: LayoutGrid,
    component: Spaces,
    info: {
      screen: 'space proposals',
      topic: 'rooms',
      text: 'An agent can propose a House and rooms. A person who may create them approves or declines; nothing exists until then, unless the workspace allows agents to create spaces.',
    },
  },
];
