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
  const run = await db
    .selectFrom('run')
    .select('denied_read_count')
    .where('id', '=', message.run_id)
    .executeTakeFirstOrThrow();

  const messageIds = stored.filter((s) => s.kind === 'message').map((s) => s.id);
  const decisionIds = stored.filter((s) => s.kind === 'decision_revision').map((s) => s.id);
  const publicationIds = stored.filter((s) => s.kind === 'publication').map((s) => s.id);
  // A publication is visible to readers of its audience room or `direct` members of its source room.
  const pubRows = publicationIds.length
    ? await db
        .selectFrom('publication')
        .select(['id', 'audience_room_id', 'source_room_id'])
        .where('id', 'in', publicationIds)
        .execute()
    : [];
  // A task is readable by the readers of its output room, like the compiler's I-1 check.
  const taskIds = [...new Set(stored.filter((s) => s.kind === 'task').map((s) => s.id))];
  const taskRows = taskIds.length
    ? await db
        .selectFrom('task')
        .select(['id', 'title', 'output_room_id'])
        .where('id', 'in', taskIds)
        .where('workspace_id', '=', actor.workspaceId)
        .execute()
    : [];
  const taskReaders = await roomReaders(db, [...new Set(taskRows.map((r) => r.output_room_id))]);
  const visibleTasks = new Map(
    taskRows
      .filter((r) => taskReaders.get(r.output_room_id)?.has(actor.principalId) ?? false)
      .map((r) => [r.id, r.title] as const),
  );
  // A draft is readable by the readers of its room, as over HTTP (`room.read`).
  const artifactIds = [...new Set(stored.filter((s) => s.kind === 'artifact').map((s) => s.id))];
  const artifactRows = artifactIds.length
    ? await db
        .selectFrom('artifact')
        .select(['id', 'title', 'room_id'])
        .where('id', 'in', artifactIds)
        .where('workspace_id', '=', actor.workspaceId)
        .execute()
    : [];
  const artifactReaders = await roomReaders(db, [...new Set(artifactRows.map((r) => r.room_id))]);
  const visibleArtifacts = new Map(
    artifactRows
      .filter((r) => artifactReaders.get(r.room_id)?.has(actor.principalId) ?? false)
      .map((r) => [r.id, r.title] as const),
  );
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
  const pubReaders = await roomReaders(db, [...new Set(pubRows.map((r) => r.audience_room_id))]);
  const directSource = new Set(
    pubRows.length
      ? (
          await db
            .selectFrom('room_member')
            .select('room_id')
            .where('principal_id', '=', actor.principalId)
            .where('access', '=', 'direct')
            .where('room_id', 'in', [...new Set(pubRows.map((r) => r.source_room_id))])
            .execute()
        ).map((r) => r.room_id)
      : [],
  );
  const visiblePublications = new Set(
    pubRows
      .filter(
        (r) =>
          (pubReaders.get(r.audience_room_id)?.has(actor.principalId) ?? false) ||
          directSource.has(r.source_room_id),
      )
      .map((r) => r.id),
  );

  const sourceRoomNames = new Map(
    pubRows.length
      ? (
          await db
            .selectFrom('room')
            .select(['id', 'name'])
            .where('id', 'in', [...new Set(pubRows.map((r) => r.source_room_id))])
            .execute()
        ).map((r) => [r.id, r.name] as const)
      : [],
  );
  const sourceRoomOf = new Map(pubRows.map((r) => [r.id, r.source_room_id] as const));

  const sources: ProvenanceSourceDto[] = [];
  let hiddenCount = 0;
  for (const s of stored) {
    const visible =
      s.kind === 'agent_definition' ||
      (s.kind === 'publication' && visiblePublications.has(s.id)) ||
      (s.kind === 'task' && visibleTasks.has(s.id)) ||
      (s.kind === 'artifact' && visibleArtifacts.has(s.id)) ||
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
      // A release record is labelled by its source room, which the release label already shows (10 §3).
      title:
        s.kind === 'task'
          ? (visibleTasks.get(s.id) ?? null)
          : s.kind === 'artifact'
            ? (visibleArtifacts.get(s.id) ?? null)
            : null,
      sourceRoomName:
        s.kind === 'publication'
          ? (sourceRoomNames.get(sourceRoomOf.get(s.id) ?? '') ?? null)
          : null,
    });
  }
  return ProvenanceDto.parse({
    runId: message.run_id,
    sources,
    hiddenCount,
    deniedReadCount: run.denied_read_count,
  });
}
