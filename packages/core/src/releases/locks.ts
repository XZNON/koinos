import type { Tx } from '@koinos/db';
import { sql } from 'kysely';
import { KoinosError } from '../errors.js';
import { lockRoom } from '../sends/locks.js';
import type { PublicationRow } from './read.js';

/**
 * Locks a publication for a decision in the one order every path uses (04 Lock order: task, room,
 * decision, publication, action, approval). An unlocked read finds the rooms and the cited
 * decisions; then the source and audience rooms in sorted ID order, the cited decisions
 * `FOR SHARE` (release only), and the publication `FOR UPDATE`. The row is re-read after the
 * locks, so every guard sees committed state. `not_found` when the publication is absent.
 */
export async function lockForPublication(
  tx: Tx,
  workspaceId: string,
  publicationId: string,
  options: { decisions: boolean },
): Promise<PublicationRow> {
  const peek = await tx
    .selectFrom('publication')
    .select(['source_room_id', 'audience_room_id', 'cited_decision_revision_ids'])
    .where('id', '=', publicationId)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirst();
  if (!peek) throw new KoinosError('not_found', 'Not found');
  for (const roomId of [...new Set([peek.source_room_id, peek.audience_room_id])].sort()) {
    await lockRoom(tx, roomId);
  }
  if (options.decisions && peek.cited_decision_revision_ids.length > 0) {
    await sql`SELECT id FROM decision WHERE id IN (SELECT decision_id FROM decision_revision WHERE id = ANY(${[...peek.cited_decision_revision_ids]}::uuid[])) ORDER BY id FOR SHARE`.execute(
      tx,
    );
  }
  return tx
    .selectFrom('publication')
    .selectAll()
    .where('id', '=', publicationId)
    .forUpdate()
    .executeTakeFirstOrThrow();
}
