import { ProvenanceDto, type ProvenanceSourceDto } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { roomReaders } from '../authz/audience.js';
import { KoinosError } from '../errors.js';
import { authorizeRoom } from '../places/rooms.js';

interface StoredSource {
  kind: string;
  id: string;
  revision: number;
  reason: string;
}

/**
 * "Why?" for an agent message (`GET /messages/:id/provenance`): the manifest sources of the run that
 * wrote it which the viewer may read, plus a count of those they may not (INV-04). A message the
 * viewer cannot read, in another workspace, or not written by a run, is `not_found`.
 */
export async function getProvenance(
  db: Db,
  actor: Actor,
  messageId: string,
): Promise<ProvenanceDto> {
  const message = await db
    .selectFrom('message')
    .select(['room_id', 'run_id'])
    .where('id', '=', messageId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!message || !message.run_id) throw new KoinosError('not_found', 'Not found');
  await authorizeRoom(db, actor, message.room_id, 'room.read');
  const manifest = await db
    .selectFrom('manifest')
    .select('sources')
    .where('run_id', '=', message.run_id)
    .executeTakeFirst();
  if (!manifest) throw new KoinosError('not_found', 'Not found');
  const stored = manifest.sources as unknown as StoredSource[];

  const messageIds = stored.filter((s) => s.kind === 'message').map((s) => s.id);
  const decisionIds = stored.filter((s) => s.kind === 'decision_revision').map((s) => s.id);
  const msgRooms = messageIds.length
    ? await db
        .selectFrom('message')
        .select(['id', 'room_id'])
        .where('id', 'in', messageIds)
        .execute()
    : [];
  const decRooms = decisionIds.length
    ? await db
        .selectFrom('decision_revision as r')
        .innerJoin('decision as d', 'd.id', 'r.decision_id')
        .select(['r.id', 'd.room_id', 'd.release_scope'])
        .where('r.id', 'in', decisionIds)
        .execute()
    : [];
  const roomOf = new Map<string, string>([
    ...msgRooms.map((m) => [m.id, m.room_id] as const),
    ...decRooms.map((d) => [d.id, d.room_id] as const),
  ]);
  const readers = await roomReaders(db, [...new Set(roomOf.values())]);

  const sources: ProvenanceSourceDto[] = [];
  let hiddenCount = 0;
  for (const s of stored) {
    const visible =
      s.kind === 'agent_definition' ||
      (roomOf.has(s.id) && (readers.get(roomOf.get(s.id) ?? '')?.has(actor.principalId) ?? false));
    if (!visible) {
      hiddenCount += 1;
      continue;
    }
    sources.push({
      kind: s.kind as ProvenanceSourceDto['kind'],
      id: s.id,
      revision: s.revision,
      reason: s.reason,
    });
  }
  return ProvenanceDto.parse({ runId: message.run_id, sources, hiddenCount });
}
