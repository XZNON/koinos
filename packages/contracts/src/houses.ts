import { z } from 'zod';
import { AgentDto } from './agents.js';
import { CommandKey, PrincipalRef, Uuid, listOf } from './common.js';
import { HouseDecisionHeadDto } from './decisions.js';
import { RoomSummaryDto } from './rooms.js';
import { HouseLevel } from './states.js';

/** `POST /houses`. The creator receives a `full` grant with `isAdmin` (ruling 3). */
export const CreateHouseBody = z.object({
  commandKey: CommandKey,
  name: z.string().trim().min(1).max(100),
});
export type CreateHouseBody = z.infer<typeof CreateHouseBody>;

/** `PUT /houses/:id/grants/:principalId`. */
export const SetGrantBody = z.object({
  commandKey: CommandKey,
  level: HouseLevel,
  isAdmin: z.boolean().default(false),
});
export type SetGrantBody = z.infer<typeof SetGrantBody>;

/** Body of the `DELETE` and bodiless-command routes: the key only. */
export const CommandBody = z.object({ commandKey: CommandKey });
export type CommandBody = z.infer<typeof CommandBody>;

export const HouseGrantDto = z.object({
  principal: PrincipalRef,
  level: HouseLevel,
  isAdmin: z.boolean(),
});
export type HouseGrantDto = z.infer<typeof HouseGrantDto>;

/** A House in a list; `myGrant` is null for a workspace admin who holds no grant. */
export const HouseSummaryDto = z.object({
  id: Uuid,
  name: z.string(),
  myGrant: z.object({ level: HouseLevel, isAdmin: z.boolean() }).nullable(),
});
export type HouseSummaryDto = z.infer<typeof HouseSummaryDto>;

/** `GET /houses/:id`: `rooms` holds only rooms the actor can reach (direct or ask-only). */
export const HouseDto = HouseSummaryDto.extend({
  grants: z.array(HouseGrantDto),
  rooms: z.array(RoomSummaryDto),
  /** The House's `house`-scope agents (D24). */
  agents: z.array(AgentDto),
  /** Approved heads of the House's house-scope decisions (10 §2). */
  decisionHeads: z.array(HouseDecisionHeadDto),
});
export type HouseDto = z.infer<typeof HouseDto>;

export const HouseListDto = listOf(HouseSummaryDto);
export type HouseListDto = z.infer<typeof HouseListDto>;
