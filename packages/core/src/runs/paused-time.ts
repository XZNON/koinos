import type { Db } from '@koinos/db';

/**
 * Total time a run spent `paused_provider`, derived from its `run.paused_provider` and
 * `run.running` events (ruling 10 on #23): each pause runs to the next other `run.*` event, and an
 * open pause counts up to `now`. No column holds it.
 */
export async function pausedMillis(db: Db, runId: string, now: Date = new Date()): Promise<number> {
  const events = await db
    .selectFrom('event')
    .select(['kind', 'created_at'])
    .where('subject_kind', '=', 'run')
    .where('subject_id', '=', runId)
    .where('kind', 'like', 'run.%')
    .orderBy('seq')
    .execute();
  let total = 0;
  let since: Date | null = null;
  for (const e of events) {
    if (e.kind === 'run.paused_provider') {
      since ??= e.created_at;
    } else if (since) {
      total += e.created_at.getTime() - since.getTime();
      since = null;
    }
  }
  if (since) total += Math.max(0, now.getTime() - since.getTime());
  return total;
}
