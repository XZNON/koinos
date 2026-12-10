import {
  type EventDto,
  JUDGMENT_THRESHOLD,
  JudgmentDecidedPayload,
  JudgmentDismissedPayload,
  type JudgmentRef,
  type JudgmentSubjectKind,
} from '@koinos/contracts';

/** One advisory that is still showing for a subject (10; INV-11: it never changes any state). */
export interface ActiveJudgment {
  judgmentId: string;
  op: 'conflict_warning' | 'decision_chip';
  p: number;
  refs: readonly JudgmentRef[];
  seq: number;
}

/**
 * The fold of a room's judgment events: active advisories by `kind:id` of their subject, plus the
 * dismissed judgment ids. A dismissal that arrives before its `decided` still hides it, and a
 * redelivered event leaves the state as it was.
 */
export interface JudgmentState {
  readonly active: ReadonlyMap<string, ActiveJudgment>;
  readonly dismissed: ReadonlySet<string>;
}

export const EMPTY_JUDGMENTS: JudgmentState = { active: new Map(), dismissed: new Set() };

const subjectKey = (kind: JudgmentSubjectKind, id: string) => `${kind}:${id}`;

export function applyJudgmentEvents(
  state: JudgmentState,
  events: readonly EventDto[],
): JudgmentState {
  const relevant = events.filter(
    (e) => e.kind === 'judgment.decided' || e.kind === 'judgment.dismissed',
  );
  if (relevant.length === 0) return state;
  const active = new Map(state.active);
  const dismissed = new Set(state.dismissed);
  for (const e of relevant) {
    if (e.kind === 'judgment.dismissed') {
      const p = JudgmentDismissedPayload.safeParse(e.payload);
      if (!p.success) continue;
      dismissed.add(p.data.judgmentId);
      const key = subjectKey(p.data.subjectKind, p.data.subjectId);
      if (active.get(key)?.judgmentId === p.data.judgmentId) active.delete(key);
      continue;
    }
    const p = JudgmentDecidedPayload.safeParse(e.payload);
    if (!p.success || dismissed.has(p.data.judgmentId)) continue;
    // The server only writes shown rows; the client also refuses anything below the threshold or
    // without a warning to show, so an advisory is never invented from a weak payload.
    if (p.data.p < JUDGMENT_THRESHOLD) continue;
    const shown =
      p.data.op === 'conflict_warning'
        ? p.data.label === 'conflicts' && p.data.refs.length > 0
        : p.data.label === 'decision';
    if (!shown) continue;
    const key = subjectKey(p.data.subjectKind, p.data.subjectId);
    const old = active.get(key);
    if (old && old.seq > e.seq) continue;
    active.set(key, {
      judgmentId: p.data.judgmentId,
      op: p.data.op,
      p: p.data.p,
      refs: p.data.refs,
      seq: e.seq,
    });
  }
  return { active, dismissed };
}

/** Hides one judgment locally once the server accepted its dismissal. */
export function hideJudgment(state: JudgmentState, judgmentId: string): JudgmentState {
  const active = new Map(state.active);
  for (const [key, j] of active) if (j.judgmentId === judgmentId) active.delete(key);
  return { active, dismissed: new Set(state.dismissed).add(judgmentId) };
}

export function activeFor(
  state: JudgmentState,
  kind: JudgmentSubjectKind,
  id: string,
): ActiveJudgment | null {
  return state.active.get(subjectKey(kind, id)) ?? null;
}
