import type {
  ArtifactDto,
  ArtifactSummaryDto,
  CreateArtifactBody,
  SaveDraftBody,
} from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome, type CommandResult } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { authorizeRoom } from '../places/rooms.js';
import { retireActiveApprovals } from './approvals.js';
import { actionDtos, revisionDtos, type RevisionRow } from './dto.js';
import {
  effectiveCitedPublicationIds,
  effectiveDecisionRevisionIds,
  type DecisionRevisionRef,
} from './effective-sources.js';
import { assertController, lockRoomGeneration } from './guards.js';
import { placeSourceHolds } from './holds.js';
import {
  assertRunGeneration,
  authorizeRunRoom,
  loadRunManifest,
  type RunWrite,
} from './run-guards.js';
import { authorizeArtifact, loadArtifactRoom } from './load.js';

export const CREATE_ARTIFACT_ROUTE_ID = 'POST /rooms/:id/artifacts';
export const SAVE_DRAFT_ROUTE_ID = 'POST /artifacts/:id/revisions';

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

interface Manifest {
  decisionRevisionIds: readonly string[];
  publicationIds: readonly string[];
}

/**
 * Declared sources must be readable in the room (orchestrator ruling 9): a released publication
 * addressed to or from the room, a decision revision of a decision in the room or released to the
 * House. Anything else is `not_found` (INV-04). Returns refs for every ID in `compare` as well.
 */
async function resolveSources(
  tx: Tx,
  workspaceId: string,
  roomId: string,
  declared: { decisions: readonly string[]; publications: readonly string[] },
  compare: readonly string[],
): Promise<Map<string, DecisionRevisionRef>> {
  const room = await tx
    .selectFrom('room')
    .select('house_id')
    .where('id', '=', roomId)
    .executeTakeFirstOrThrow();
  const decisionIds = [...new Set(declared.decisions)];
  const refs = new Map<string, DecisionRevisionRef>();
  const all = [...new Set([...decisionIds, ...compare])];
  if (all.length > 0) {
    const rows = await tx
      .selectFrom('decision_revision as r')
      .innerJoin('decision as d', 'd.id', 'r.decision_id')
      .innerJoin('room as dr', 'dr.id', 'd.room_id')
      .select([
        'r.id',
        'r.decision_id',
        'r.rev_no',
        'r.status',
        'd.room_id',
        'd.release_scope',
        'dr.house_id',
      ])
      .where('d.workspace_id', '=', workspaceId)
      .where('r.id', 'in', all)
      .execute();
    for (const r of rows) refs.set(r.id, { id: r.id, decisionId: r.decision_id, revNo: r.rev_no });
    for (const id of decisionIds) {
      const r = rows.find((x) => x.id === id);
      const readable =
        r &&
        (r.status === 'approved' || r.status === 'superseded') &&
        (r.room_id === roomId ||
          (r.release_scope === 'house' && room.house_id !== null && r.house_id === room.house_id));
      if (!readable) throw notFound();
    }
  }
  const publicationIds = [...new Set(declared.publications)];
  if (publicationIds.length > 0) {
    const found = await tx
      .selectFrom('publication')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('id', 'in', publicationIds)
      .where('state', 'in', ['released', 'source_updated'])
      .where((eb) =>
        eb.or([eb('audience_room_id', '=', roomId), eb('source_room_id', '=', roomId)]),
      )
      .execute();
    if (found.length !== publicationIds.length) throw notFound();
  }
  return refs;
}

/**
 * Inserts the next revision of `artifactId` (or the first) with effective sources and the `stale`
 * flag, and moves the artifact head. The caller holds the artifact row (`FOR UPDATE`) for a save.
 */
async function insertRevision(
  tx: Tx,
  input: {
    actor: Actor;
    roomId: string;
    artifactId: string;
    revNo: number;
    body: string;
    declaredDecisions: readonly string[];
    declaredPublications: readonly string[];
    carriedDecisions: readonly string[];
    carriedPublications: readonly string[];
    manifest?: Manifest;
    runId?: string;
  },
): Promise<RevisionRow> {
  const manifest = input.manifest ?? { decisionRevisionIds: [], publicationIds: [] };
  const refs = await resolveSources(
    tx,
    input.actor.workspaceId,
    input.roomId,
    { decisions: input.declaredDecisions, publications: input.declaredPublications },
    [...input.carriedDecisions, ...manifest.decisionRevisionIds],
  );
  const basedOn = effectiveDecisionRevisionIds({
    declared: input.declaredDecisions,
    manifest: manifest.decisionRevisionIds,
    carried: input.carriedDecisions,
    refs,
  });
  const candidatePubs = [
    ...new Set([
      ...input.declaredPublications,
      ...manifest.publicationIds,
      ...input.carriedPublications,
    ]),
  ];
  const supersededBy = new Map<string, string | null>();
  if (candidatePubs.length > 0) {
    const rows = await tx
      .selectFrom('publication')
      .select(['id', 'superseded_by'])
      .where('workspace_id', '=', input.actor.workspaceId)
      .where('id', 'in', candidatePubs)
      .execute();
    for (const r of rows) supersededBy.set(r.id, r.superseded_by);
  }
  const cites = effectiveCitedPublicationIds({
    declared: input.declaredPublications,
    manifest: manifest.publicationIds,
    carried: input.carriedPublications,
    supersededBy,
  });
  // 08 §7: lock the decisions FOR SHARE so a concurrent approval that supersedes a based_on
  // revision either commits before this read (stale) or waits for this save.
  let stale = false;
  if (basedOn.length > 0) {
    await sql`SELECT id FROM decision WHERE id IN (SELECT decision_id FROM decision_revision WHERE id = ANY(${basedOn}::uuid[])) FOR SHARE`.execute(
      tx,
    );
    const heads = await tx
      .selectFrom('decision_revision')
      .select('status')
      .where('id', 'in', basedOn)
      .execute();
    stale = heads.some((h) => h.status !== 'approved');
  }
  return tx
    .insertInto('artifact_revision')
    .values({
      artifact_id: input.artifactId,
      rev_no: input.revNo,
      body: input.body,
      author_principal_id: input.actor.principalId,
      run_id: input.runId ?? null,
      based_on_decision_revision_ids: basedOn,
      cites_publication_ids: cites,
      stale,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

async function artifactDto(
  db: Db | Tx,
  actor: Actor,
  artifactId: string,
  revNo?: number,
): Promise<ArtifactDto> {
  const artifact = await db
    .selectFrom('artifact')
    .selectAll()
    .where('id', '=', artifactId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!artifact) throw notFound();
  const revision = await db
    .selectFrom('artifact_revision')
    .selectAll()
    .where('artifact_id', '=', artifactId)
    .where('rev_no', '=', revNo ?? artifact.head_rev_no)
    .executeTakeFirst();
  if (!revision) throw notFound();
  const [revisionDto] = await revisionDtos(db, actor.workspaceId, [revision]);
  if (!revisionDto) throw new KoinosError('internal', 'Revision was not stored');
  const actions = await db
    .selectFrom('action')
    .selectAll()
    .where('artifact_id', '=', artifactId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return {
    id: artifact.id,
    roomId: artifact.room_id,
    taskId: artifact.task_id,
    title: artifact.title,
    headRevNo: artifact.head_rev_no,
    revision: revisionDto,
    actions: await actionDtos(db, actor, actions),
    createdAt: artifact.created_at.toISOString(),
  };
}

/** `POST /rooms/:id/artifacts` G: a new draft with revision 1. */
export function createArtifactCommand(
  db: Db,
  actor: Actor,
  roomId: string,
  body: CreateArtifactBody,
  run?: RunWrite,
  person?: Actor,
): Promise<CommandOutcome<ArtifactDto>> {
  const who = person ?? actor;
  return runCommand<ArtifactDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: CREATE_ARTIFACT_ROUTE_ID,
      authorize: async (d) => {
        if (run) return authorizeRunRoom(roomId, run);
        await authorizeRoom(d, who, roomId, 'room.read');
        await assertController(d, who, roomId);
      },
      params: { id: roomId },
      body,
    },
    async (tx) => {
      if (run) await assertRunGeneration(tx, run.auth, roomId);
      else await lockRoomGeneration(tx, actor.workspaceId, roomId, body.controlGeneration);
      if (body.taskId) {
        const task = await tx
          .selectFrom('task')
          .select('id')
          .where('id', '=', body.taskId)
          .where('workspace_id', '=', actor.workspaceId)
          .where('room_id', '=', roomId)
          .executeTakeFirst();
        if (!task) throw notFound();
      }
      const artifact = await tx
        .insertInto('artifact')
        .values({
          workspace_id: actor.workspaceId,
          room_id: roomId,
          task_id: body.taskId ?? null,
          title: body.title,
          head_rev_no: 1,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      const revision = await insertRevision(tx, {
        actor,
        roomId,
        artifactId: artifact.id,
        revNo: 1,
        body: body.body,
        declaredDecisions: body.basedOnDecisionRevisionIds,
        declaredPublications: body.citesPublicationIds,
        carriedDecisions: [],
        carriedPublications: [],
        ...(run ? { manifest: await loadRunManifest(tx, run.auth), runId: run.auth.runId } : {}),
      });
      await appendEvent(tx, {
        workspaceId: actor.workspaceId,
        roomId,
        kind: 'artifact.created',
        subjectKind: 'artifact',
        subjectId: artifact.id,
        actorPrincipalId: actor.principalId,
        realPrincipalId: actor.realPrincipalId,
        payload: { artifactId: artifact.id, revNo: revision.rev_no, stale: revision.stale },
      });
      return { status: 201, body: await artifactDto(tx, actor, artifact.id) };
    },
  );
}

/**
 * `POST /artifacts/:id/revisions` G: saves the next revision. `baseRevNo` must be the head, else
 * `409 head_moved`. Proposed actions follow the head and their active approvals retire (INV-12).
 */
export function saveDraftCommand(
  db: Db,
  actor: Actor,
  artifactId: string,
  body: SaveDraftBody,
  run?: RunWrite,
  person?: Actor,
): Promise<CommandOutcome<ArtifactDto>> {
  const who = person ?? actor;
  return runCommand<ArtifactDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: SAVE_DRAFT_ROUTE_ID,
      authorize: async (d) => {
        const roomId = await loadArtifactRoom(d, who, artifactId);
        if (run) return authorizeRunRoom(roomId, run);
        await authorizeRoom(d, who, roomId, 'room.read');
        await assertController(d, who, roomId);
      },
      params: { id: artifactId },
      body,
    },
    (tx) => saveDraftTx(tx, actor, artifactId, body, run),
  );
}

/** The save inside a transaction, for the command and for race tests. */
export async function saveDraftTx(
  tx: Tx,
  actor: Actor,
  artifactId: string,
  body: SaveDraftBody,
  run?: RunWrite,
): Promise<CommandResult<ArtifactDto>> {
  const artifact = await tx
    .selectFrom('artifact')
    .selectAll()
    .where('id', '=', artifactId)
    .where('workspace_id', '=', actor.workspaceId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (run) await assertRunGeneration(tx, run.auth, artifact.room_id);
  else {
    await lockRoomGeneration(tx, actor.workspaceId, artifact.room_id, body.controlGeneration);
  }
  if (body.baseRevNo !== artifact.head_rev_no) {
    throw new KoinosError('head_moved', 'The draft changed since you opened it', {
      headRevNo: artifact.head_rev_no,
    });
  }
  const head = await tx
    .selectFrom('artifact_revision')
    .select(['based_on_decision_revision_ids', 'cites_publication_ids'])
    .where('artifact_id', '=', artifactId)
    .where('rev_no', '=', artifact.head_rev_no)
    .executeTakeFirstOrThrow();
  const revision = await insertRevision(tx, {
    actor,
    roomId: artifact.room_id,
    artifactId,
    revNo: artifact.head_rev_no + 1,
    body: body.body,
    declaredDecisions: body.basedOnDecisionRevisionIds,
    declaredPublications: body.citesPublicationIds,
    carriedDecisions: head.based_on_decision_revision_ids,
    carriedPublications: head.cites_publication_ids,
    ...(run ? { manifest: await loadRunManifest(tx, run.auth), runId: run.auth.runId } : {}),
  });
  await tx
    .updateTable('artifact')
    .set({ head_rev_no: revision.rev_no })
    .where('id', '=', artifactId)
    .execute();
  const proposed = await tx
    .selectFrom('action')
    .select('id')
    .where('artifact_id', '=', artifactId)
    .where('state', '=', 'proposed')
    .orderBy('id')
    .forUpdate()
    .execute();
  const by = { actorPrincipalId: actor.principalId, realPrincipalId: actor.realPrincipalId };
  if (proposed.length > 0) {
    const ids = proposed.map((p) => p.id);
    await tx
      .updateTable('action')
      .set({ artifact_revision_id: revision.id, version: sql`version + 1` })
      .where('id', 'in', ids)
      .execute();
    await retireActiveApprovals(
      tx,
      { workspaceId: actor.workspaceId, actionIds: ids },
      'revision_changed',
      by,
    );
    for (const id of ids) {
      await placeSourceHolds(
        tx,
        { id, workspaceId: actor.workspaceId },
        {
          id: revision.id,
          basedOn: revision.based_on_decision_revision_ids,
          cites: revision.cites_publication_ids,
        },
      );
    }
  }
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: artifact.room_id,
    kind: 'artifact.revision_saved',
    subjectKind: 'artifact',
    subjectId: artifactId,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { artifactId, revNo: revision.rev_no, stale: revision.stale },
  });
  return { status: 201, body: await artifactDto(tx, actor, artifactId) };
}

/** `GET /rooms/:id/artifacts`. */
export async function listArtifacts(
  db: Db,
  actor: Actor,
  roomId: string,
): Promise<ArtifactSummaryDto[]> {
  await authorizeRoom(db, actor, roomId, 'room.read');
  const rows = await db
    .selectFrom('artifact')
    .selectAll()
    .where('room_id', '=', roomId)
    .where('workspace_id', '=', actor.workspaceId)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  return rows.map((a) => ({
    id: a.id,
    roomId: a.room_id,
    taskId: a.task_id,
    title: a.title,
    headRevNo: a.head_rev_no,
    createdAt: a.created_at.toISOString(),
  }));
}

/** `GET /artifacts/:id?rev`. */
export async function getArtifact(
  db: Db,
  actor: Actor,
  artifactId: string,
  revNo?: number,
): Promise<ArtifactDto> {
  await authorizeArtifact(db, actor, artifactId);
  return artifactDto(db, actor, artifactId, revNo);
}
