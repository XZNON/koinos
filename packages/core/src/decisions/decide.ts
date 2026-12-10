import type { DecideBody, DecisionRevisionDto, RevisionCommandBody } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { hasRoomRole } from '../authz/roles.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { enqueueConflictRecheck } from '../feed/judgment-trigger.js';
import { authorizeRoom } from '../places/rooms.js';
import {
  lockWatcherScope,
  runWatcher,
  ScopeGrew,
  scopeCovered,
  watcherScope,
} from '../watcher/index.js';
import { lockRoom } from '../sends/locks.js';
import { revisionDto } from './read.js';
import { assertApprovable, assertProposed, mayDecide } from './rules.js';

export const APPROVE_ROUTE_ID = 'POST /decision-revisions/:id/approve';
export const REJECT_ROUTE_ID = 'POST /decision-revisions/:id/reject';
export const WITHDRAW_ROUTE_ID = 'POST /decision-revisions/:id/withdraw';

/** Test seam: runs after the watcher scope is locked and before `decision FOR UPDATE`. */
export const testHooks: { afterScopeLock?: (() => Promise<void>) | undefined } = {};

/** Runs `fn` again when the scope grew or Postgres chose it as a deadlock victim (bounded). */
async function retrying<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (attempt < 5 && (e instanceof ScopeGrew || code === '40P01')) continue;
      throw e;
    }
  }
}

type Kind = 'approve' | 'reject' | 'withdraw';

async function revisionRoom(db: Db | Tx, actor: Actor, revisionId: string) {
  const row = await db
    .selectFrom('decision_revision as r')
    .innerJoin('decision as d', 'd.id', 'r.decision_id')
    .select(['d.id as decision_id', 'd.room_id', 'r.proposed_by'])
    .where('r.id', '=', revisionId)
    .where('d.workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!row) throw new KoinosError('not_found', 'Not found');
  return row;
}

/** 404 (cannot read the room) then 403 (role), before the receipt (06 pipeline). */
async function authorizeDecide(db: Db, actor: Actor, revisionId: string, kind: Kind) {
  const r = await revisionRoom(db, actor, revisionId);
  await authorizeRoom(db, actor, r.room_id, 'room.read');
  const authority = await hasRoomRole(
    db,
    actor.workspaceId,
    r.room_id,
    actor.principalId,
    'decision_authority',
  );
  const own = r.proposed_by === actor.principalId;
  if (!mayDecide(kind, { authority, own })) {
    throw new KoinosError('forbidden', 'Only a decision authority can decide a revision');
  }
}

/**
 * Approves a proposed revision against the expected head (INV-25). Lock order (#36 Q7): tasks, then
 * rooms (the watcher's scope, taken first), then `decision FOR UPDATE`, then actions
 * (`FOR UPDATE`, in the watcher), then approvals. A save or a propose takes room, then
 * `decision FOR SHARE`, then action, so they interleave without a cycle. The old head becomes
 * `superseded` before the new one is `approved` (`decision_one_head_uq`), and the watcher runs in
 * this transaction when a head was superseded.
 */
export async function approveRevisionTx(
  tx: Tx,
  actor: Actor,
  revisionId: string,
  body: Pick<DecideBody, 'expectedHeadRevNo'>,
): Promise<DecisionRevisionDto> {
  const found = await revisionRoom(tx, actor, revisionId);
  const peek = await tx
    .selectFrom('decision_revision')
    .select('id')
    .where('decision_id', '=', found.decision_id)
    .where('status', '=', 'approved')
    .executeTakeFirst();
  // Tasks, then rooms (the scope includes the decision's room); a first approval has no scope.
  if (!peek) await lockRoom(tx, found.room_id);
  const locked = peek
    ? await lockWatcherScope(tx, actor.workspaceId, found.decision_id, peek.id)
    : { taskIds: [], roomIds: [] };
  await testHooks.afterScopeLock?.();
  const decision = await tx
    .selectFrom('decision')
    .selectAll()
    .where('id', '=', found.decision_id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const rev = await tx
    .selectFrom('decision_revision')
    .selectAll()
    .where('id', '=', revisionId)
    .executeTakeFirstOrThrow();
  assertProposed(rev.status as DecisionRevisionDto['status']);
  const head = await tx
    .selectFrom('decision_revision')
    .select('id')
    .where('decision_id', '=', decision.id)
    .where('status', '=', 'approved')
    .executeTakeFirst();
  if (head) {
    const now = await watcherScope(tx, actor.workspaceId, decision.id, head.id);
    if (!scopeCovered(now, locked)) throw new ScopeGrew();
  }
  assertApprovable({
    expectedHeadRevNo: body.expectedHeadRevNo,
    headRevNo: decision.head_rev_no,
    headRevisionId: head?.id ?? null,
    supersedesRevisionId: rev.supersedes_revision_id,
  });
  if (head) {
    await tx
      .updateTable('decision_revision')
      .set({ status: 'superseded' })
      .where('id', '=', head.id)
      .execute();
  }
  const approved = await tx
    .updateTable('decision_revision')
    .set({ status: 'approved', decided_by: actor.principalId, decided_at: sql`now()` })
    .where('id', '=', revisionId)
    .returningAll()
    .executeTakeFirstOrThrow();
  await tx
    .updateTable('decision')
    .set({ head_rev_no: approved.rev_no })
    .where('id', '=', decision.id)
    .execute();
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: decision.room_id,
    kind: 'decision_revision.approved',
    subjectKind: 'decision_revision',
    subjectId: revisionId,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: {
      decisionId: decision.id,
      revNo: approved.rev_no,
      supersededRevisionId: head?.id ?? null,
    },
  });
  if (head) {
    await runWatcher(tx, {
      workspaceId: actor.workspaceId,
      decisionId: decision.id,
      key: decision.key,
      superseded: head.id,
      approved: revisionId,
      by: { actorPrincipalId: actor.principalId, realPrincipalId: actor.realPrincipalId },
    });
  } else {
    // A first approval supersedes nothing, so the watcher does not run; the advisory re-check still does.
    await enqueueConflictRecheck(tx, {
      workspaceId: actor.workspaceId,
      decisionId: decision.id,
      approvedRevisionId: revisionId,
    });
  }
  return revisionDto(approved);
}

/** Rejects (authority) or withdraws (proposer or authority) a proposed revision. */
export async function closeRevisionTx(
  tx: Tx,
  actor: Actor,
  revisionId: string,
  status: 'rejected' | 'withdrawn',
): Promise<DecisionRevisionDto> {
  const found = await revisionRoom(tx, actor, revisionId);
  await tx.selectFrom('room').select('id').where('id', '=', found.room_id).forUpdate().execute();
  await tx
    .selectFrom('decision')
    .select('id')
    .where('id', '=', found.decision_id)
    .forUpdate()
    .execute();
  const rev = await tx
    .selectFrom('decision_revision')
    .selectAll()
    .where('id', '=', revisionId)
    .executeTakeFirstOrThrow();
  assertProposed(rev.status as DecisionRevisionDto['status']);
  const row = await tx
    .updateTable('decision_revision')
    .set({ status, decided_by: actor.principalId, decided_at: sql`now()` })
    .where('id', '=', revisionId)
    .returningAll()
    .executeTakeFirstOrThrow();
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: found.room_id,
    kind: status === 'rejected' ? 'decision_revision.rejected' : 'decision_revision.withdrawn',
    subjectKind: 'decision_revision',
    subjectId: revisionId,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { decisionId: found.decision_id, revNo: row.rev_no },
  });
  return revisionDto(row);
}

function command(
  routeId: string,
  kind: Kind,
  run: (tx: Tx, actor: Actor, id: string, body: DecideBody) => Promise<DecisionRevisionDto>,
) {
  return (
    db: Db,
    actor: Actor,
    revisionId: string,
    body: DecideBody | RevisionCommandBody,
  ): Promise<CommandOutcome<DecisionRevisionDto>> =>
    retrying(() =>
      runCommand<DecisionRevisionDto>(
        db,
        {
          principalId: actor.principalId,
          commandKey: body.commandKey,
          routeId,
          authorize: (d) => authorizeDecide(d, actor, revisionId, kind),
          params: { id: revisionId },
          body,
        },
        async (tx) => ({
          status: 200,
          body: await run(tx, actor, revisionId, body as DecideBody),
        }),
      ),
    );
}

export const approveRevisionCommand = command(APPROVE_ROUTE_ID, 'approve', approveRevisionTx);
export const rejectRevisionCommand = command(REJECT_ROUTE_ID, 'reject', (tx, a, id) =>
  closeRevisionTx(tx, a, id, 'rejected'),
);
export const withdrawRevisionCommand = command(WITHDRAW_ROUTE_ID, 'withdraw', (tx, a, id) =>
  closeRevisionTx(tx, a, id, 'withdrawn'),
);
