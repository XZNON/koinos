import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentDefinitionFile,
  type AgentTemplateKey,
  type CreateAgentBody,
} from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { withTx } from '@koinos/db';
import { sql } from 'kysely';
import { parse } from 'yaml';
import { KoinosError } from '../errors.js';
import { getSystemPrincipalId } from '../places/workspaces.js';

/** Where an agent belongs (04 S15): a room (its master, a personal agent's Home, a room role), a House or, for a helper (S16), one task. */
export type AgentPlace =
  | { scope: 'room'; roomId: string }
  | { scope: 'house'; houseId: string }
  | { scope: 'task'; taskId: string };

/** Reads and validates every `*.yaml` file of `dir` (`config/agents`). The `key` must be the file name. */
export function loadAgentTemplates(dir: string): AgentDefinitionFile[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.yaml'))
    .sort();
  return files.map((f) => {
    const parsed = AgentDefinitionFile.safeParse(parse(readFileSync(path.join(dir, f), 'utf8')));
    if (!parsed.success) {
      throw new Error(`Invalid agent definition ${f}: ${parsed.error.issues[0]?.message ?? ''}`);
    }
    if (`${parsed.data.key}.yaml` !== f)
      throw new Error(`Agent template ${f}: key must be the file name`);
    return parsed.data;
  });
}

/** `config/agents` of the repository (and of the image): `src/` and `dist/` sit at the same depth. */
export const DEFAULT_AGENTS_DIR = fileURLToPath(
  new URL('../../../../config/agents', import.meta.url),
);

let templates: readonly AgentDefinitionFile[] | undefined;

/** The templates new agents are created from. Set at boot, before `syncAgentDefinitions`. */
export function setAgentTemplates(next: readonly AgentDefinitionFile[]): void {
  templates = next;
}

export function templateByKey(key: AgentTemplateKey): AgentDefinitionFile {
  templates ??= loadAgentTemplates(DEFAULT_AGENTS_DIR);
  const t = templates.find((x) => x.key === key);
  if (!t) throw new KoinosError('internal', `No agent template ${key} is loaded`);
  return t;
}

/** INV-31: a grant or `accepts` list beyond the template's, or a route that is not `selectable`, is `validation_failed`. */
export function validateRoleFields(
  t: AgentDefinitionFile,
  f: { toolGrant: readonly string[]; accepts: readonly string[]; modelRoute: string },
  selectableRoutes: readonly string[],
): void {
  if (f.toolGrant.some((x) => !t.tool_grant.includes(x as never))) {
    throw new KoinosError('validation_failed', 'The tool grant goes beyond the template', {
      field: 'toolGrant',
    });
  }
  if (f.accepts.some((x) => !t.accepts.includes(x))) {
    throw new KoinosError('validation_failed', 'Accepted task kinds go beyond the template', {
      field: 'accepts',
    });
  }
  if (!selectableRoutes.includes(f.modelRoute)) {
    throw new KoinosError('validation_failed', 'This model route cannot be chosen', {
      field: 'modelRoute',
    });
  }
}

export interface DefinitionFields {
  templateKey: AgentTemplateKey;
  kind: string;
  team: string | null;
  accepts: string[];
  modelRoute: string;
  toolGrant: string[];
  systemPrompt: string;
  direction: string;
  place: AgentPlace;
  createdBy: string | null;
}

export async function insertVersion(
  tx: Tx,
  workspaceId: string,
  principalId: string,
  version: number,
  f: DefinitionFields,
  status: 'ready' | 'suspended' = 'ready',
): Promise<string> {
  const row = await tx
    .insertInto('agent_definition')
    .values({
      workspace_id: workspaceId,
      principal_id: principalId,
      version,
      kind: f.kind,
      template_key: f.templateKey,
      scope: f.place.scope,
      room_id: f.place.scope === 'room' ? f.place.roomId : null,
      house_id: f.place.scope === 'house' ? f.place.houseId : null,
      task_id: f.place.scope === 'task' ? f.place.taskId : null,
      created_by: f.createdBy,
      team: f.team,
      accepts: f.accepts,
      model_route: f.modelRoute,
      tool_grant: f.toolGrant,
      system_prompt: f.systemPrompt,
      direction: f.direction,
      status,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export interface CreateAgentInput {
  workspaceId: string;
  templateKey: AgentTemplateKey;
  place: AgentPlace;
  displayName?: string;
  actsForPrincipalId?: string;
  createdBy?: string | null;
  duty?: string;
  team?: string | null;
  toolGrant?: string[];
  accepts?: string[];
  modelRoute?: string;
}

/** Creates an agent principal with version 1 from a template; unset fields take the template's defaults. */
export async function createAgentFromTemplate(
  tx: Tx,
  input: CreateAgentInput,
): Promise<{ principalId: string; definitionId: string }> {
  const t = templateByKey(input.templateKey);
  const principal = await tx
    .insertInto('principal')
    .values({
      workspace_id: input.workspaceId,
      kind: 'agent',
      display_name: input.displayName ?? t.display_name,
      acts_for_principal_id: input.actsForPrincipalId ?? null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const definitionId = await insertVersion(tx, input.workspaceId, principal.id, 1, {
    templateKey: t.key,
    kind: t.kind,
    team: input.team ?? null,
    accepts: input.accepts ?? t.accepts,
    modelRoute: input.modelRoute ?? t.model_route,
    toolGrant: input.toolGrant ?? t.tool_grant,
    systemPrompt: t.system_prompt,
    direction: input.duty ?? t.direction,
    place: input.place,
    createdBy: input.createdBy ?? null,
  });
  return { principalId: principal.id, definitionId };
}

/**
 * The room master of a new room (05 Agent definition): "<room name> master" from `room-master`, a `direct`
 * row, and `room.master_agent_id`. A personal agent is never one (INV-31).
 */
export async function createRoomMaster(
  tx: Tx,
  input: { workspaceId: string; roomId: string; roomName: string; addedBy?: string; name?: string },
): Promise<string> {
  const { principalId } = await createAgentFromTemplate(tx, {
    workspaceId: input.workspaceId,
    templateKey: 'room-master',
    place: { scope: 'room', roomId: input.roomId },
    displayName: input.name ?? `${input.roomName} master`,
  });
  await tx
    .insertInto('room_member')
    .values({
      workspace_id: input.workspaceId,
      room_id: input.roomId,
      principal_id: principalId,
      access: 'direct',
      roles: [],
      // Boot repair of a workspace without a system principal: the master adds itself.
      added_by: input.addedBy ?? principalId,
    })
    .execute();
  await tx
    .updateTable('room')
    .set({ master_agent_id: principalId })
    .where('id', '=', input.roomId)
    .execute();
  return principalId;
}

/** The place a stored definition version belongs to, to copy it into the next version. */
export function placeOf(d: {
  scope: string;
  room_id: string | null;
  house_id: string | null;
  task_id: string | null;
}): AgentPlace {
  if (d.scope === 'task' && d.task_id) return { scope: 'task', taskId: d.task_id };
  if (d.scope === 'house' && d.house_id) return { scope: 'house', houseId: d.house_id };
  return { scope: 'room', roomId: d.room_id ?? '' };
}

const intersect = (a: readonly string[], b: readonly string[]): string[] =>
  a.filter((x) => b.includes(x));

/** Role fields from a validated create body; shared by the room and House create paths. */
export function roleFieldsFromBody(body: CreateAgentBody) {
  return {
    displayName: body.name,
    duty: body.duty,
    team: body.team ?? null,
    toolGrant: body.toolGrant,
    accepts: body.accepts,
    modelRoute: body.modelRoute,
  };
}

/**
 * Boot sync and room-master repair (08 §9), one transaction. Every non-retired agent whose latest version
 * has a template's key gets version + 1 only when the template's `system_prompt` differs or its grant or
 * `accepts` is not within the template's; duty, route, team, scope and creator are copied. Then every
 * active room without a live master gets one. Returns the number of versions added.
 */
export async function syncAgentDefinitions(
  db: Db,
  files: readonly AgentDefinitionFile[],
): Promise<number> {
  return withTx(db, async (tx) => {
    let added = 0;
    for (const t of files) {
      const rows = await tx
        .selectFrom('agent_definition')
        .selectAll()
        .where('template_key', '=', t.key)
        .orderBy('version', 'desc')
        .execute();
      const seen = new Set<string>();
      const latest = rows.filter((r) => !seen.has(r.principal_id) && seen.add(r.principal_id));
      for (const d of latest) {
        if (d.status === 'retired') continue;
        const grant = intersect(d.tool_grant, t.tool_grant);
        const accepts = intersect(d.accepts, t.accepts);
        if (
          d.system_prompt === t.system_prompt &&
          grant.length === d.tool_grant.length &&
          accepts.length === d.accepts.length
        ) {
          continue;
        }
        await insertVersion(
          tx,
          d.workspace_id,
          d.principal_id,
          d.version + 1,
          {
            templateKey: t.key,
            kind: d.kind,
            team: d.team,
            accepts,
            modelRoute: d.model_route,
            toolGrant: grant,
            systemPrompt: t.system_prompt,
            direction: d.direction,
            place: placeOf(d),
            createdBy: d.created_by,
          },
          d.status === 'suspended' ? 'suspended' : 'ready',
        );
        added += 1;
      }
    }
    await repairRoomMasters(tx);
    return added;
  });
}

/** 08 §9: a room whose master is missing, not a `room_master` or retired gets a new one; a personal agent loses stray rows. */
export async function repairRoomMasters(tx: Tx): Promise<number> {
  // INV-31: a personal agent is a member only of its owner's Home.
  await tx
    .deleteFrom('room_member')
    .where('principal_id', 'in', (eb) =>
      eb
        .selectFrom('agent_definition')
        .select('principal_id')
        .where('template_key', '=', 'personal'),
    )
    .where('room_id', 'not in', (eb) =>
      eb.selectFrom('room').select('id').where('kind', '=', 'home'),
    )
    .execute();
  const rooms = await tx
    .selectFrom('room as r')
    .leftJoin('agent_definition as d', (j) =>
      j
        .onRef('d.principal_id', '=', 'r.master_agent_id')
        .on('d.status', '<>', 'retired')
        // Only the latest version: one row per room, however many versions the master has.
        .on(
          'd.version',
          '=',
          sql<number>`(SELECT max(v.version) FROM agent_definition v WHERE v.principal_id = d.principal_id)`,
        ),
    )
    .select(['r.id', 'r.workspace_id', 'r.name', 'd.template_key'])
    .where('r.status', '=', 'active')
    .where('r.kind', '<>', 'home')
    .execute();
  let made = 0;
  for (const r of rooms) {
    if (r.template_key === 'room-master') continue;
    const system = await getSystemPrincipalId(tx, r.workspace_id).catch(() => undefined);
    await createRoomMaster(tx, {
      workspaceId: r.workspace_id,
      roomId: r.id,
      roomName: r.name,
      ...(system ? { addedBy: system } : {}),
    });
    made += 1;
  }
  return made;
}
