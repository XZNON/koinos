import type { MessageDto } from '@koinos/contracts';

export interface MessageGroup {
  message: MessageDto;
  /** Agent answers to this message, in server order. */
  answers: MessageDto[];
}

/**
 * Attaches an agent's answer under the question it replies to. Only agent-authored messages with
 * `replyToId` set to a message in the list attach; everything else keeps its place in server order.
 */
export function attachAnswers(messages: readonly MessageDto[]): MessageGroup[] {
  const ids = new Set(messages.map((m) => m.id));
  const isAnswer = (m: MessageDto) =>
    m.author.kind === 'agent' && m.replyToId !== null && ids.has(m.replyToId);
  const groups = new Map<string, MessageGroup>();
  const out: MessageGroup[] = [];
  for (const message of messages) {
    if (isAnswer(message)) continue;
    const group: MessageGroup = { message, answers: [] };
    groups.set(message.id, group);
    out.push(group);
  }
  for (const message of messages) {
    if (isAnswer(message) && message.replyToId !== null) {
      groups.get(message.replyToId)?.answers.push(message);
    }
  }
  return out;
}

/** The label above an attached answer (10 §3). */
export function answerLabel(questionAuthorName: string): string {
  return `Answer to ${questionAuthorName}`;
}
