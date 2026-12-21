import type { ProvenanceSourceDto } from '@koinos/contracts';

/** One manifest source in "Why?"; a release record is named by the room it came from (10 §3). */
export function sourceLine(s: ProvenanceSourceDto): string {
  if (s.kind === 'publication')
    return `released answer from ${s.sourceRoomName ?? 'another room'} · ${s.reason}`;
  if (s.kind === 'task') return `task · ${s.title ?? 'untitled'} · ${s.reason}`;
  if (s.kind === 'artifact')
    return `draft · ${s.title ?? 'untitled'} · revision ${s.revision} · ${s.reason}`;
  return `${s.kind.replace('_', ' ')} · revision ${s.revision} · ${s.reason}`;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Sources the viewer may not read are counted, never named (INV-04). */
export const hiddenLine = (n: number): string | null =>
  n > 0 ? `${plural(n, 'source', 'sources')} not shown` : null;

/** Reads the run attempted that were refused: a count only (10 §3). */
export const deniedLine = (n: number): string | null =>
  n > 0 ? `${plural(n, 'request', 'requests')} could not be read here` : null;
