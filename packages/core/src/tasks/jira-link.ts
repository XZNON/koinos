import type { JiraLinkBody, TaskDto, TaskGuardedBody } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { appendEvent } from '../feed/append.js';
import { readableTask } from './commands.js';
import { assertOwnerOrLead, assertTaskController, lockTaskGeneration } from './guard.js';
import { buildTaskDto } from './read.js';

/** The link is the issue key only; issue content is never stored (DN-11). */
function setLink(route: string, event: 'task.jira_linked' | 'task.jira_unlinked') {
  return (
    db: Db,
    actor: Actor,
    taskId: string,
    body: JiraLinkBody | TaskGuardedBody,
  ): Promise<CommandOutcome<TaskDto>> =>
    runCommand<TaskDto>(
      db,
      {
        principalId: actor.principalId,
        commandKey: body.commandKey,
        routeId: route,
        authorize: async (d) => {
          const task = await readableTask(d, actor, taskId);
          await assertOwnerOrLead(d, actor, task);
          assertTaskController(actor, task);
        },
        params: { id: taskId },
        body,
      },
      async (tx: Tx) => {
        const task = await lockTaskGeneration(
          tx,
          actor.workspaceId,
          taskId,
          body.controlGeneration,
        );
        const key = 'issueKey' in body ? body.issueKey : null;
        const updated = await tx
          .updateTable('task')
          .set({
            jira_issue_key: key,
            version: sql<number>`version + 1`,
            updated_at: new Date(),
          })
          .where('id', '=', task.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await appendEvent(tx, {
          workspaceId: task.workspace_id,
          roomId: task.room_id,
          kind: event,
          subjectKind: 'task',
          subjectId: task.id,
          actorPrincipalId: actor.principalId,
          realPrincipalId: actor.realPrincipalId,
          payload: { taskId: task.id, issueKey: key ?? task.jira_issue_key },
        });
        return { status: 200, body: await buildTaskDto(tx, updated) };
      },
    );
}

/** `POST /tasks/:id/jira-link` G. */
export const linkJiraCommand = setLink('POST /tasks/:id/jira-link', 'task.jira_linked');
/** `DELETE /tasks/:id/jira-link` G. */
export const unlinkJiraCommand = setLink('DELETE /tasks/:id/jira-link', 'task.jira_unlinked');
