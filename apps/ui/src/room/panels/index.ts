import {
  CheckSquare,
  FileText,
  Gavel,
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
import { Tasks } from './Tasks.js';

/** A side panel of the room screen, selected by `?panel=<id>` (10 §2). */
export interface RoomPanel {
  id: string;
  title: string;
  icon: LucideIcon;
  component: ComponentType<{ roomId: string }>;
}

// Append-only registry (11, shared-file rules): each slice adds its own panel line.
export const ROOM_PANELS: readonly RoomPanel[] = [
  { id: 'members', title: 'Members', icon: Users, component: Members },
  { id: 'audit', title: 'Audit', icon: ScrollText, component: Audit },
  { id: 'tasks', title: 'Tasks', icon: CheckSquare, component: Tasks },
  { id: 'drafts', title: 'Drafts', icon: FileText, component: Drafts },
  { id: 'decisions', title: 'Decisions', icon: Gavel, component: Decisions },
  { id: 'releases', title: 'Releases', icon: Send, component: Releases },
];
