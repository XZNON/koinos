import type { Item, TaskSummary } from '../types.js';

/** A result summary or a related task's brief is cut to this many characters; `get task:<id>` has the rest. */
export const TASK_RESULT_MAX_CHARS = 600;
export const TASK_BRIEF_MAX_CHARS = 1500;
/** Related tasks of an attempt run, so section 4 stays small. */
export const RELATED_MAX = 10;

/**
 * One task as a manifest source. Title, assignee, brief and result are person or model text and sit
 * inside `<untrusted>`; Koinos' own words (kind, status, outcome, the cut note) are the label outside.
 */
export function taskItem(t: TaskSummary, prefix = ''): Item {
  const cut = t.result !== null && t.result.length > TASK_RESULT_MAX_CHARS;
  const briefCut = t.brief !== undefined && t.brief.length > TASK_BRIEF_MAX_CHARS;
  const notes = [
    cut ? `result cut to ${TASK_RESULT_MAX_CHARS} characters` : '',
    briefCut ? `brief cut to ${TASK_BRIEF_MAX_CHARS} characters` : '',
  ].filter(Boolean);
  const label =
    `${prefix}Task (${t.kind}), status ${t.status}${t.outcome && t.outcome !== 'none' ? `, outcome ${t.outcome}` : ''}.` +
    (notes.length
      ? ` (${notes.join('; ')}; read all with the koinos get tool, ref "task:${t.id}")`
      : '');
  const lines = [
    `Title: ${t.title}`,
    `Assignee: ${t.assigneeName ?? 'none'}`,
    ...(t.brief !== undefined ? [`Brief: ${t.brief.slice(0, TASK_BRIEF_MAX_CHARS)}`] : []),
    `Result: ${t.result === null ? 'none yet' : t.result.slice(0, TASK_RESULT_MAX_CHARS)}`,
  ];
  return {
    src: { kind: 'task', id: t.id, revision: t.version },
    readers: t.readers,
    releaseCoversAudience: t.releaseCoversAudience ?? false,
    label,
    text: lines.join('\n'),
    untrusted: true,
  };
}
