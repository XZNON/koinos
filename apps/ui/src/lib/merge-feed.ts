/**
 * Merge rows keyed by the plain room `seq` (Q-13). Redelivered rows are ignored (the first copy
 * wins) and the result is always in seq order, which is the server order the chat renders.
 */
export function mergeBySeq<T extends { seq: number }>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const bySeq = new Map<number, T>();
  for (const row of existing) bySeq.set(row.seq, row);
  for (const row of incoming) if (!bySeq.has(row.seq)) bySeq.set(row.seq, row);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/** The next `after` cursor: the highest seq seen. */
export function nextCursor(cursor: number, rows: readonly { seq: number }[]): number {
  return rows.reduce((max, row) => Math.max(max, row.seq), cursor);
}
