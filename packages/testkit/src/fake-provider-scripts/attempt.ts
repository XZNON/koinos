/**
 * The attempt script (S7d, `MODE=script`): a scripted model that drives OpenCode through Code Mode
 * `execute` for attempt e2e. It is keyed on markers in the conversation, which come only from e2e task
 * titles, briefs and restart directions, never from the demo seed.
 *
 * - `[fake:report]` present: read the context, save a checkpoint, then `report` a pass.
 * - `[fake:hang]` present (and no `[fake:report]`): read the context, save a checkpoint, then stall
 *   so the attempt stays running until a person stops it.
 * - Neither: read the context and close with text.
 *
 * The first attempt of a `[fake:hang]` task stalls; any later attempt (the first conversation key already stalled)
 * reports, because the compiler's task-state section (S7c) does not carry the restart direction yet. A restart's `direction` lands in the new attempt's checkpoint notes, so "Restart with
 * `[fake:report] go on`" turns a hanging task into one that reports.
 */
import { findExecute, type ChatBody, type ChatMessage } from './g7.js';

export type AttemptStep =
  | { kind: 'tool'; name: string; args: Record<string, string> }
  | { kind: 'text'; text: string }
  | { kind: 'stall' };

const GET = `const r = await tools.koinos.get({ ref: 'context' }); return JSON.stringify(r).slice(0, 2000);`;
const CHECKPOINT = `const r = await tools.koinos.checkpoint({ completed_steps: ['read the brief'], next_step: 'verify the form', open_questions: [], evidence_refs: [] }); return JSON.stringify(r);`;
const REPORT = `const r = await tools.koinos.report({ summary: 'Verified by the scripted attempt model.', outcome: 'pass' }); return JSON.stringify(r);`;

const text = (m: ChatMessage): string =>
  typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '');

/** Conversations (by their first message) that already stalled once: the next attempt on the task reports. */
const stalled = new Set<string>();
export function resetAttemptScript(): void {
  stalled.clear();
}

export type AttemptMode = 'report' | 'hang' | 'none';

const keyOf = (messages: readonly ChatMessage[]): string =>
  text(messages.find((m) => m.role === 'user') ?? {});

/** The mode the conversation asks for; `[fake:report]` wins so a restart direction can redirect. */
export function modeOf(messages: readonly ChatMessage[]): AttemptMode {
  const all = messages.map(text).join('\n');
  if (all.includes('[fake:report]')) return 'report';
  if (all.includes('[fake:hang]')) return stalled.has(keyOf(messages)) ? 'report' : 'hang';
  return 'none';
}

/** The next step from the number of tool results already in the conversation. */
export function attemptStep(body: ChatBody): AttemptStep {
  const messages = body.messages ?? [];
  // The start race (the MCP namespace is not registered yet) repeats the step instead of advancing.
  const done = messages.filter((m) => m.role === 'tool' && !/Unknown tool/i.test(text(m))).length;
  const mode = modeOf(messages);
  const exec = findExecute(body.tools);
  const call = (code: string): AttemptStep =>
    exec
      ? { kind: 'tool', name: exec.name, args: { [exec.arg]: code } }
      : { kind: 'text', text: 'Done.' };
  if (done === 0) return call(GET);
  if (mode === 'none') return { kind: 'text', text: 'Done.' };
  if (done === 1) return call(CHECKPOINT);
  if (mode === 'hang') {
    stalled.add(keyOf(messages));
    return { kind: 'stall' };
  }
  if (done === 2) return call(REPORT);
  return { kind: 'text', text: 'Done.' };
}
