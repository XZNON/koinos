import type {
  PatProposeSpaceInput,
  ProposeSpaceInput,
  ProposeSpaceOutput,
} from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { runCommand } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { authorizeRoom } from '../places/rooms.js';
import { loadActor } from '../places/principals.js';
import type { PatAuth } from '../pat/token.js';
import type { RunAuth } from '../runs/token.js';
import { agentActor, assertRunGeneration } from '../sends/run-guards.js';
import { proposeSpaceTx } from './propose.js';

/**
 * `propose_space` for a run token (07): in the run's audience room only. The tool is in the grant
 * and the run is not read-only, the control generation is checked (INV-22) and the JSON-RPC id is
 * the command key (INV-24). Places are only ever created as the person the run acts for.
 */
export async function bridgeProposeSpace(
  db: Db,
  auth: RunAuth,
  input: ProposeSpaceInput,
  callId: string | number,
): Promise<ProposeSpaceOutput> {
  if (auth.readOnly || !auth.toolGrant.includes('propose_space')) {
    throw new KoinosError('forbidden', 'This tool is not available to this run');
  }
  const out = await runCommand<ProposeSpaceOutput>(
    db,
    {
      principalId: auth.agentPrincipalId,
      commandKey: `run:${auth.runId}:${String(callId)}`,
      routeId: 'mcp propose_space',
      authorize: async () => {},
      body: input,
    },
    async (tx) => {
      await assertRunGeneration(tx, auth, auth.audienceRoomId);
      const body = await proposeSpaceTx(tx, {
        agent: agentActor(auth),
        actingFor: await loadActor(tx, auth.actingForPrincipalId),
        roomId: auth.audienceRoomId,
        input,
        runId: auth.runId,
      });
      return { status: 200, body };
    },
  );
  return out.body;
}

/**
 * PAT `propose_space` (07): in a room the person can read and post in. Under `allow` the person's
 * own authority decides whether the places are created now.
 */
export async function patProposeSpace(
  db: Db,
  auth: PatAuth,
  input: PatProposeSpaceInput,
): Promise<ProposeSpaceOutput> {
  const { command_key: commandKey, room_id: roomId, ...fields } = input;
  const out = await runCommand<ProposeSpaceOutput>(
    db,
    {
      principalId: auth.agent.principalId,
      commandKey,
      routeId: 'mcp pat propose_space',
      authorize: async (d) => {
        await authorizeRoom(d, auth.person, roomId, 'room.read');
        await authorizeRoom(d, auth.person, roomId, 'room.post');
      },
      body: input,
    },
    async (tx) => ({
      status: 200,
      body: await proposeSpaceTx(tx, {
        agent: auth.agent,
        actingFor: auth.person,
        roomId,
        input: fields,
      }),
    }),
  );
  return out.body;
}
