import type { MessageDto } from '@koinos/contracts';
import type { ComponentType } from 'react';
import { RecordDecisionAction } from './RecordDecisionAction.js';

/** One per-message action under a message in the chat (10 §3). */
export interface MessageAction {
  id: string;
  /** Whether to offer it for this message; the server still decides what is allowed. */
  appliesTo: (message: MessageDto) => boolean;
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
    component: RecordDecisionAction,
  },
];
