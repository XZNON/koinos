import { z } from 'zod';
import { CommandKey, PrincipalRef, Uuid } from './common.js';
import { AgentKind, RoomAccess, TaskKind } from './states.js';

/** Tool names of 07; a definition grant lists a subset. */
export const TOOL_NAMES = [
  'get',
  'reply',
  'save_draft',
  'propose_decision',
  'delegate',
  'ask',
  'request_input',
  'checkpoint',
  'report',
  'propose_send',
  'direct_task',
] as const;
export const ToolName = z.enum(TOOL_NAMES);
export type ToolName = z.infer<typeof ToolName>;

/** `agent_definition.template_key`: the four base templates of `config/agents` (D24). */
export const AgentTemplateKey = z.enum(['room-master', 'worker', 'reviewer', 'personal']);
export type AgentTemplateKey = z.infer<typeof AgentTemplateKey>;

/** The templates a person may create an agent role from (V1-54). */
export const RoleTemplateKey = z.enum(['worker', 'reviewer']);
export type RoleTemplateKey = z.infer<typeof RoleTemplateKey>;

/** `agent_definition.scope` (04 S15): a room, a House or, for a helper (S16), one task. */
export const AgentScope = z.enum(['room', 'house', 'task']);
export type AgentScope = z.infer<typeof AgentScope>;

/**
 * One `config/agents/<key>.yaml` file: a base template (08 §9). `tool_grant` and `accepts` are the
 * maximum; `model_route`, `direction` and `display_name` are the defaults. A template names no team.
 */
export const AgentDefinitionFile = z
  .object({
    key: AgentTemplateKey,
    kind: AgentKind,
    display_name: z.string().min(1),
    accepts: z.array(z.string()).default([]),
    model_route: z.string().min(1),
    tool_grant: z.array(ToolName).min(1),
    system_prompt: z.string().min(1),
    direction: z.string().default(''),
  })
  .strict();
export type AgentDefinitionFile = z.infer<typeof AgentDefinitionFile>;

/** Human-written text of a role: 1-40 characters of name, 1-2,000 of duty (06 Agents). */
export const AgentName = z.string().trim().min(1).max(40);
export const AgentDuty = z.string().trim().min(1).max(2_000);
const Team = z.string().trim().min(1).max(40);

/** `POST /rooms/:id/agents` (06). */
export const CreateAgentBody = z.object({
  commandKey: CommandKey,
  templateKey: RoleTemplateKey,
  name: AgentName,
  duty: AgentDuty,
  toolGrant: z.array(ToolName).min(1),
  accepts: z.array(TaskKind),
  modelRoute: z.string().min(1),
  team: Team.optional(),
});
export type CreateAgentBody = z.infer<typeof CreateAgentBody>;

/** `POST /houses/:id/agents`: the same, plus the rooms of the House it joins. */
export const CreateHouseAgentBody = CreateAgentBody.extend({ roomIds: z.array(Uuid) });
export type CreateHouseAgentBody = z.infer<typeof CreateHouseAgentBody>;

/** `PUT /agents/:principalId/rooms`. */
export const SetAgentRoomsBody = z.object({ commandKey: CommandKey, roomIds: z.array(Uuid) });
export type SetAgentRoomsBody = z.infer<typeof SetAgentRoomsBody>;

/** `PATCH /agents/:principalId`: fields not given are copied; `team: null` clears the team. */
export const UpdateAgentBody = z.object({
  commandKey: CommandKey,
  version: z.number().int().positive(),
  name: AgentName.optional(),
  duty: AgentDuty.optional(),
  toolGrant: z.array(ToolName).min(1).optional(),
  accepts: z.array(TaskKind).optional(),
  modelRoute: z.string().min(1).optional(),
  team: Team.nullable().optional(),
});
export type UpdateAgentBody = z.infer<typeof UpdateAgentBody>;

export const AgentStatus = z.enum(['ready', 'suspended', 'retired']);
export type AgentStatus = z.infer<typeof AgentStatus>;

/** An agent as a viewer sees it (06 Agents). `duty` is `agent_definition.direction`. */
export const AgentDto = z.object({
  principal: PrincipalRef,
  definitionId: Uuid,
  version: z.number().int().positive(),
  templateKey: AgentTemplateKey,
  kind: AgentKind,
  scope: AgentScope,
  room: z.object({ id: Uuid, name: z.string() }).optional(),
  house: z.object({ id: Uuid, name: z.string() }).optional(),
  task: z.object({ id: Uuid, title: z.string() }).optional(),
  team: z.string().nullable(),
  accepts: z.array(z.string()),
  toolGrant: z.array(z.string()),
  modelRoute: z.string(),
  duty: z.string(),
  createdBy: PrincipalRef.nullable(),
  status: AgentStatus,
  /** Only rooms the viewer can read. */
  rooms: z.array(z.object({ id: Uuid, name: z.string(), access: RoomAccess })),
  viewerCan: z.object({ edit: z.boolean(), retire: z.boolean(), setRooms: z.boolean() }),
});
export type AgentDto = z.infer<typeof AgentDto>;

/** `GET /rooms/:id/agents`: the master first, then every agent with a row in the room. */
export const RoomAgentsDto = z.object({
  items: z.array(AgentDto),
  viewerCan: z.object({ add: z.boolean() }),
});
export type RoomAgentsDto = z.infer<typeof RoomAgentsDto>;

/** `GET /agent-templates`: `worker` and `reviewer` with their maxima and defaults, and the `selectable` routes. */
export const AgentTemplatesDto = z.object({
  templates: z.array(
    z.object({
      key: RoleTemplateKey,
      kind: AgentKind,
      displayName: z.string(),
      duty: z.string(),
      accepts: z.array(z.string()),
      toolGrant: z.array(ToolName),
      modelRoute: z.string(),
    }),
  ),
  routes: z.array(z.string()),
});
export type AgentTemplatesDto = z.infer<typeof AgentTemplatesDto>;
