import type { SubjectKind } from '@koinos/contracts';
import {
  ArrowLeftRight,
  Bell,
  Bot,
  FileText,
  Gavel,
  Hand,
  LayoutGrid,
  ListChecks,
  MessageSquare,
  Send,
  Users,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Partial<Record<SubjectKind, LucideIcon>> = {
  message: MessageSquare,
  reply_request: MessageSquare,
  task: ListChecks,
  attempt: ListChecks,
  run: Bot,
  artifact: FileText,
  publication: FileText,
  decision: Gavel,
  decision_revision: Gavel,
  action: Send,
  approval: Send,
  hold: Hand,
  handoff: ArrowLeftRight,
  room: Users,
  room_member: Users,
  house: Users,
  space_proposal: LayoutGrid,
};

/** Decorative icon for what a notification is about; the kind is also spelled out in the row text. */
export function SubjectIcon({ kind }: { kind: SubjectKind }) {
  const Icon = ICONS[kind] ?? Bell;
  return <Icon aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />;
}
