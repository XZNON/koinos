import type {
  AgentSpacesMode,
  PutWorkspaceSettingsBody,
  WorkspaceSettingsDto,
} from '@koinos/contracts';
import { AgentSpacesMode as AgentSpacesModeSchema } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { check } from '../authz/check.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';

export const PUT_SETTINGS_ROUTE_ID = 'PUT /workspace/settings';

/** The workspace's mode for agent-proposed spaces (D25). */
export async function agentSpacesMode(db: Db, workspaceId: string): Promise<AgentSpacesMode> {
  const row = await db
    .selectFrom('workspace')
    .select('agent_spaces')
    .where('id', '=', workspaceId)
    .executeTakeFirst();
  if (!row) throw new KoinosError('not_found', 'Not found');
  return AgentSpacesModeSchema.parse(row.agent_spaces);
}

/** `GET /workspace/settings`: any member reads it. */
export async function getWorkspaceSettings(db: Db, actor: Actor): Promise<WorkspaceSettingsDto> {
  return { agentSpaces: await agentSpacesMode(db, actor.workspaceId) };
}

/** `PUT /workspace/settings`: a workspace admin sets it. No room, so the receipt is the record. */
export function putWorkspaceSettingsCommand(
  db: Db,
  actor: Actor,
  body: PutWorkspaceSettingsBody,
): Promise<CommandOutcome<WorkspaceSettingsDto>> {
  return runCommand<WorkspaceSettingsDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: PUT_SETTINGS_ROUTE_ID,
      authorize: () => {
        check(actor, 'workspace.settings.set', {
          kind: 'workspace',
          workspaceId: actor.workspaceId,
        });
        return Promise.resolve();
      },
      body,
    },
    async (tx) => {
      await tx
        .updateTable('workspace')
        .set({ agent_spaces: body.agentSpaces })
        .where('id', '=', actor.workspaceId)
        .execute();
      return { status: 200, body: { agentSpaces: body.agentSpaces } };
    },
  );
}
