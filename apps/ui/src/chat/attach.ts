import type { MessageDto } from '@koinos/contracts';

export interface MessageGroup {
  message: MessageDto;
  /** Agent answers to this message, in server order. */
  answers: MessageDto[];
  /** Answers that arrived right after this message while their question sits further up (10 §3). */
  arrivals: Arrival[];
}

export interface Arrival {
  question: MessageDto;
  answer: MessageDto;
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
    const group: MessageGroup = { message, answers: [], arrivals: [] };
    groups.set(message.id, group);
    out.push(group);
  }
  for (const message of messages) {
    if (isAnswer(message) && message.replyToId !== null) {
      const question = groups.get(message.replyToId);
      question?.answers.push(message);
      // Where the answer arrived: after the last top-level message posted before it. When that is
      // its own question, nothing came in between and no arrival line is needed.
      if (question) {
        const before = out.filter((g) => g.message.seq < message.seq).at(-1);
        if (before && before !== question) {
          before.arrivals.push({ question: question.message, answer: message });
        }
      }
    }
  }
  return out;
}

/** The label above an attached answer (10 §3). */
export function answerLabel(questionAuthorName: string): string {
  return `Answer to ${questionAuthorName}`;
}

export const QUOTE_MAX = 80;

/** A one-line quote of a question: whitespace folded, cut at about 80 characters on a word edge. */
export function quoteOf(body: string): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  if (flat.length <= QUOTE_MAX) return flat;
  const cut = flat.slice(0, QUOTE_MAX);
  const edge = cut.lastIndexOf(' ');
  return `${(edge > QUOTE_MAX / 2 ? cut.slice(0, edge) : cut).trimEnd()}…`;
}

/** The line left where an answer arrived, away from its question. */
export function arrivalLine({ question, answer }: Arrival): string {
  return `${answer.author.displayName} answered ${question.author.displayName}: "${quoteOf(question.body)}"`;
}
