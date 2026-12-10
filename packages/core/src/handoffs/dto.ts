import {
  HandoffKind,
  HandoffState,
  type HandoffDto,
  type HandoffWaitingFor,
} from '@koinos/contracts';
import type { DB, Db, Tx } from '@koinos/db';
import type { Selectable } from 'kysely';
import { KoinosError } from '../errors.js';
import { checkpointState } from './checkpoint.js';
import { viewerCanOf } from './rules.js';
import { principalRefs } from '../places/principals.js';

export type HandoffRow = Selectable<DB['handoff']>;

/** Builds the DTOs of handoff rows: target names and both parties in a few queries. */
export async function toHandoffDtos(
  db: Db | Tx,
  rows: HandoffRow[],
  viewerId?: string,
): Promise<HandoffDto[]> {
  const first = rows[0];
  if (!first) return [];
  const refs = await principalRefs(
    db,
    first.workspace_id,
    rows.flatMap((r) => [r.from_principal_id, r.to_principal_id]),
  );
  const taskIds = rows.flatMap((r) => (r.task_id ? [r.task_id] : []));
  const tasks = taskIds.length
    ? await db
        .selectFrom('task')
        .select(['id', 'title', 'room_id', 'control_generation', 'ownership_generation'])
        .where('id', 'in', taskIds)
        .execute()
    : [];
  const roomIds = rows.flatMap((r) => (r.room_id ? [r.room_id] : []));
  const rooms = roomIds.length
    ? await db
        .selectFrom('room')
        .select(['id', 'name', 'control_generation', 'ownership_generation'])
        .where('id', 'in', roomIds)
        .execute()
    : [];
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const waiting = new Map<string, HandoffWaitingFor>();
  for (const r of rows) {
    if (r.state !== 'pending_checkpoint') continue;
    const target = r.task_id
      ? { kind: 'task' as const, id: r.task_id }
      : { kind: 'room' as const, id: r.room_id ?? '' };
    waiting.set(r.id, await checkpointState(db, target));
  }
  const now = new Date();
  return rows.map((r): HandoffDto => {
    const from = refs.get(r.from_principal_id);
    const to = refs.get(r.to_principal_id);
    const task = r.task_id ? taskById.get(r.task_id) : undefined;
    const room = r.room_id ? roomById.get(r.room_id) : undefined;
    const roomId = task?.room_id ?? room?.id;
    if (!from || !to || !roomId || (!task && !room)) {
      throw new KoinosError('internal', 'Handoff is missing a party or its target');
    }
    return {
      id: r.id,
      kind: HandoffKind.parse(r.kind),
      target: task
        ? { kind: 'task', id: task.id, name: task.title }
        : { kind: 'room', id: roomId, name: room?.name ?? '' },
      roomId,
      from,
      to,
      state: HandoffState.parse(r.state),
      expectedGeneration: r.expected_generation,
      offerExpiresAt: r.offer_expires_at.toISOString(),
      ...(r.lease_expires_at ? { leaseExpiresAt: r.lease_expires_at.toISOString() } : {}),
      ...(waiting.has(r.id) ? { waitingFor: waiting.get(r.id) } : {}),
      ...(r.decided_at ? { decidedAt: r.decided_at.toISOString() } : {}),
      viewerCan: viewerCanOf(
        {
          kind: HandoffKind.parse(r.kind),
          state: HandoffState.parse(r.state),
          fromId: r.from_principal_id,
          toId: r.to_principal_id,
          offerExpiresAt: r.offer_expires_at,
          expectedGeneration: r.expected_generation,
          currentGeneration: currentGeneration(r.kind, task ?? room),
        },
        viewerId,
        now,
      ),
    };
  });
}

export async function toHandoffDto(
  db: Db | Tx,
  row: HandoffRow,
  viewerId?: string,
): Promise<HandoffDto> {
  const [dto] = await toHandoffDtos(db, [row], viewerId);
  if (!dto) throw new KoinosError('internal', 'Handoff is missing');
  return dto;
}

/** The generation an accept must match: control for a lease, ownership for a transfer. */
function currentGeneration(
  kind: string,
  target: { control_generation: number; ownership_generation: number } | undefined,
): number {
  if (!target) return -1;
  return kind === 'lease' ? target.control_generation : target.ownership_generation;
}
