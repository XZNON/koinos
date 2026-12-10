import type { JudgmentSubjectKind } from '@koinos/contracts';
import type { Db } from '@koinos/db';

export interface JudgmentSubject {
  kind: JudgmentSubjectKind;
  id: string;
  workspaceId: string;
  roomId: string;
  houseId: string | null;
  judgmentsEnabled: boolean;
  text: string;
  authorKind: string | null;
  /** Who gets the P2 conflict notification (ruling 5); null when nobody is known. */
  notifyPrincipalId: string | null;
  /** What the notification references: artifact revisions point at the artifact. */
  notifySubject: { kind: 'message' | 'artifact' | 'task'; id: string };
}

/** The person who started the run, or the task owner for an attempt run. */
async function runRequester(db: Db, runId: string | null): Promise<string | null> {
  if (!runId) return null;
  const row = await db
    .selectFrom('run as r')
    .leftJoin('reply_request as q', 'q.id', 'r.reply_request_id')
    .leftJoin('task as t', 't.id', 'r.task_id')
    .select(['q.requested_by', 't.owner_principal_id'])
    .where('r.id', '=', runId)
    .executeTakeFirst();
  return row?.requested_by ?? row?.owner_principal_id ?? null;
}

/** Loads what an evaluation needs; null when the subject is missing. */
export async function loadSubject(
  db: Db,
  kind: JudgmentSubjectKind,
  id: string,
): Promise<JudgmentSubject | null> {
  if (kind === 'message') {
    const m = await db
      .selectFrom('message as m')
      .innerJoin('room as r', 'r.id', 'm.room_id')
      .innerJoin('principal as p', 'p.id', 'm.author_principal_id')
      .select([
        'm.workspace_id',
        'm.room_id',
        'm.body',
        'm.run_id',
        'r.house_id',
        'r.judgments_enabled',
        'p.kind as author_kind',
      ])
      .where('m.id', '=', id)
      .executeTakeFirst();
    if (!m) return null;
    return {
      kind,
      id,
      workspaceId: m.workspace_id,
      roomId: m.room_id,
      houseId: m.house_id,
      judgmentsEnabled: m.judgments_enabled,
      text: m.body,
      authorKind: m.author_kind,
      notifyPrincipalId: m.author_kind === 'user' ? null : await runRequester(db, m.run_id),
      notifySubject: { kind: 'message', id },
    };
  }
  if (kind === 'artifact_revision') {
    const v = await db
      .selectFrom('artifact_revision as v')
      .innerJoin('artifact as a', 'a.id', 'v.artifact_id')
      .innerJoin('room as r', 'r.id', 'a.room_id')
      .innerJoin('principal as p', 'p.id', 'v.author_principal_id')
      .select([
        'a.id as artifact_id',
        'a.workspace_id',
        'a.room_id',
        'v.body',
        'v.run_id',
        'v.author_principal_id',
        'r.house_id',
        'r.judgments_enabled',
        'p.kind as author_kind',
      ])
      .where('v.id', '=', id)
      .executeTakeFirst();
    if (!v) return null;
    return {
      kind,
      id,
      workspaceId: v.workspace_id,
      roomId: v.room_id,
      houseId: v.house_id,
      judgmentsEnabled: v.judgments_enabled,
      text: v.body,
      authorKind: v.author_kind,
      notifyPrincipalId:
        v.author_kind === 'user' ? v.author_principal_id : await runRequester(db, v.run_id),
      notifySubject: { kind: 'artifact', id: v.artifact_id },
    };
  }
  const t = await db
    .selectFrom('task as t')
    .innerJoin('room as r', 'r.id', 't.room_id')
    .select([
      't.workspace_id',
      't.room_id',
      't.title',
      't.brief',
      't.owner_principal_id',
      'r.house_id',
      'r.judgments_enabled',
    ])
    .where('t.id', '=', id)
    .executeTakeFirst();
  if (!t) return null;
  return {
    kind,
    id,
    workspaceId: t.workspace_id,
    roomId: t.room_id,
    houseId: t.house_id,
    judgmentsEnabled: t.judgments_enabled,
    text: `${t.title}\n${t.brief}`,
    authorKind: null,
    notifyPrincipalId: t.owner_principal_id,
    notifySubject: { kind: 'task', id },
  };
}
