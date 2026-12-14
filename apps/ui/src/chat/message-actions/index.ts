import type { MessageDto } from '@koinos/contracts';
import type { ComponentType } from 'react';
import { RecordChip } from '../../judgments/RecordChip.js';
import { MessageNote } from './MessageNote.js';
import { RecordDecisionAction } from './RecordDecisionAction.js';

/** One per-message action under a message in the chat (10 §3). */
export interface MessageAction {
  id: string;
  /** Whether to offer it for this message; the server still decides what is allowed. */
  appliesTo: (message: MessageDto) => boolean;
  /** Also render under an agent answer attached to its question (S12 conflict notes). */
  onAnswers?: boolean;
  /** `toolbar` (the row's hover toolbar) or `flow` (stays visible under the text; the default). */
  placement?: 'toolbar' | 'flow';
  component: ComponentType<{ message: MessageDto }>;
}

/**
 * Append-only registry (11, shared-file rules): each slice adds its own action line. S12 reuses it
 * for the "Record?" chip.
 */
export const MESSAGE_ACTIONS: readonly MessageAction[] = [
  {
    id: 'record-decision',
    // Only people's messages are recorded as decisions; an agent's reply is not a source to quote.
    appliesTo: (m) => m.author.kind === 'user',
    placement: 'toolbar',
    component: RecordDecisionAction,
  },
  // S12: "Record?" on a person's message; the component hides itself unless the advisory is active
  // and the viewer is the author or holds `decision_authority`.
  { id: 'record-chip', appliesTo: (m) => m.author.kind === 'user', component: RecordChip },
  // S12: the conflict note under an agent's message.
  {
    id: 'conflict-note',
    onAnswers: true,
    appliesTo: (m) => m.author.kind === 'agent' || m.author.kind === 'external_agent',
    component: MessageNote,
  },
];
