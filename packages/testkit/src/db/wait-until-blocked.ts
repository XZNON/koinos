import type { Db } from '@koinos/db';
import { sql } from 'kysely';

/**
 * Resolves when some backend of this database waits on a lock, so a race test knows its second
 * transaction really queued behind the first. Throws when nothing blocks within `timeoutMs`:
 * a test that cannot prove the interleaving fails instead of passing by luck.
 */
export async function waitUntilBlocked(db: Db, timeoutMs = 5000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const r = await sql<{ n: string }>`
      SELECT count(*)::text AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(db);
    if (Number(r.rows[0]?.n ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('the second transaction never blocked on a lock');
}
