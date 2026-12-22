import { z } from 'zod';
import { CommandKey, IsoTimestamp, PrincipalRef, Uuid } from './common.js';
import { PatCommandKey } from './pat.js';

/** `workspace.agent_spaces` (D25): whether agent-proposed Houses and rooms wait for a person. */
export const AgentSpacesMode = z.enum(['ask', 'allow']);
export type AgentSpacesMode = z.infer<typeof AgentSpacesMode>;

/** `GET /workspace/settings`, `PUT /workspace/settings`. */
export const WorkspaceSettingsDto = z.object({ agentSpaces: AgentSpacesMode });
export type WorkspaceSettingsDto = z.infer<typeof WorkspaceSettingsDto>;

export const PutWorkspaceSettingsBody = z.object({
  commandKey: CommandKey,
  agentSpaces: AgentSpacesMode,
});
export type PutWorkspaceSettingsBody = z.infer<typeof PutWorkspaceSettingsBody>;

const Name = z.string().trim().min(1).max(100);

const ProposedRoom = z
  .object({
    name: Name,
    purpose: z.string().trim().min(1).max(200),
    members: z.array(Name).max(20).default([]),
    lead: Name.optional(),
    agents: z.array(Name).max(3).default([]),
  })
  .strict();

const uniqueRoomNames = (v: { rooms: { name: string }[] }): boolean => {
  const names = v.rooms.map((r) => r.name.toLowerCase());
  return new Set(names).size === names.length;
};
const UNIQUE = { message: 'Room names must be unique within one proposal', path: ['rooms'] };

/** The fields of `propose_space` (07); the PAT form adds `command_key` and `room_id`. */
export const ProposeSpaceFields = z
  .object({
    house_name: Name.optional(),
    rooms: z.array(ProposedRoom).min(1).max(8),
  })
  .strict();

/**
 * `propose_space` (07, D25): a new House by name, or rooms in the House of the room the tool is
 * called from. People and agents are named as the room shows them; code resolves the names.
 */
export const ProposeSpaceInput = ProposeSpaceFields.refine(uniqueRoomNames, UNIQUE);
export type ProposeSpaceInput = z.infer<typeof ProposeSpaceInput>;

export const PatProposeSpaceInput = z
  .object({ command_key: PatCommandKey, room_id: Uuid, ...ProposeSpaceFields.shape })
  .strict()
  .refine(uniqueRoomNames, UNIQUE);
export type PatProposeSpaceInput = z.infer<typeof PatProposeSpaceInput>;

export const SpaceProposalState = z.enum(['proposed', 'approved', 'declined']);
export type SpaceProposalState = z.infer<typeof SpaceProposalState>;

export const ProposeSpaceOutput = z.object({
  proposal_id: Uuid,
  state: z.enum(['proposed', 'approved']),
  fell_back: z.boolean(),
  house_id: Uuid.nullable(),
  room_ids: z.array(Uuid),
});
export type ProposeSpaceOutput = z.infer<typeof ProposeSpaceOutput>;

/** One card of the room's `spaces` panel. Names were written by an agent, so the UI labels them. */
export const SpaceProposalDto = z.object({
  id: Uuid,
  roomId: Uuid,
  state: SpaceProposalState,
  createdVia: z.enum(['approval', 'allow']).nullable(),
  fellBack: z.boolean(),
  proposedBy: PrincipalRef,
  actingFor: PrincipalRef,
  house: z.object({ id: Uuid.nullable(), name: z.string(), isNew: z.boolean() }),
  rooms: z.array(
    z.object({
      name: z.string(),
      purpose: z.string(),
      members: z.array(PrincipalRef),
      lead: PrincipalRef.nullable(),
      agents: z.array(PrincipalRef),
    }),
  ),
  createdHouseId: Uuid.nullable(),
  createdRoomIds: z.array(Uuid),
  decidedBy: PrincipalRef.nullable(),
  decidedAt: IsoTimestamp.nullable(),
  createdAt: IsoTimestamp,
  viewerCan: z.object({ approve: z.boolean(), decline: z.boolean() }),
});
export type SpaceProposalDto = z.infer<typeof SpaceProposalDto>;

export const SpaceProposalCommandBody = z.object({ commandKey: CommandKey });
export type SpaceProposalCommandBody = z.infer<typeof SpaceProposalCommandBody>;
