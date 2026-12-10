import type { Tx } from '@koinos/db';
import { KoinosError } from '../errors.js';
import type { AttemptReport } from '../tasks/attempt-end.js';
import type { TaskRow } from '../tasks/guard.js';
import type { Who } from '../tasks/lifecycle.js';
import { assertCitesReadable, insertPendingPublication } from './request.js';

/**
 * 05 Task `report` for kind `ask` (the agent path): the answer becomes a `pending` publication to
 * `requested_in_room_id`, written in the answering room only. Its cited revisions are the declared
 * ones (readable from the answering room) plus the decision revisions of the reporting run's
 * manifest (ruling 4 on #45), so a later approval reaches `source_updated` (Q-02) even when the
 * model omits them. Nothing is released automatically, whatever the citations. Returns the
 * publication's ID.
 */
export async function recordAskAnswer(
  tx: Tx,
  task: TaskRow,
  who: Who,
  report: AttemptReport,
): Promise<string> {
  if (!report.answer)
    throw new KoinosError('validation_failed', 'An ask is answered with `answer`');
  const declared = report.citedDecisionRevisionIds ?? [];
  await assertCitesReadable(tx, task.workspace_id, task.room_id, declared);
  const manifest = report.runId
    ? await tx
        .selectFrom('manifest')
        .select('decision_revision_ids')
        .where('run_id', '=', report.runId)
        .executeTakeFirst()
    : undefined;
  return insertPendingPublication(tx, {
    workspaceId: task.workspace_id,
    sourceRoomId: task.room_id,
    audienceRoomId: task.requested_in_room_id,
    taskId: task.id,
    body: report.answer,
    cited: [...declared, ...(manifest?.decision_revision_ids ?? [])],
    by: { actorPrincipalId: who.principalId, realPrincipalId: who.realPrincipalId },
  });
}
