import type { ProposeSpaceInput, SpaceProposalDto } from '@koinos/contracts';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { memberWithHome, roomWithMaster, type MemberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listRoomReaders } from '../authz/readers.js';
import { postMessageCommand } from '../chat/messages.js';
import { KoinosError } from '../errors.js';
import { claimRun } from '../runs/claim.js';
import { authenticateRunToken, type RunAuth } from '../runs/token.js';
import {
  approveSpaceProposalCommand,
  bridgeProposeSpace,
  declineSpaceProposalCommand,
  getWorkspaceSettings,
  listRoomSpaceProposals,
  putWorkspaceSettingsCommand,
} from './index.js';

let t: TestDb;
let n = 0;
const key = (): string => `01900000-0000-7000-8000-${(++n + 5000).toString(16).padStart(12, '0')}`;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const GRANT = ['get', 'reply', 'propose_space', 'propose_decision'];

interface World {
  ws: string;
  houseId: string;
  roomId: string;
  masterId: string;
  asha: MemberWithHome; // requester, acts-for person
  ben: MemberWithHome; // full grant
  cleo: MemberWithHome; // explicit grant and a row in the proposal room
  dana: MemberWithHome; // workspace admin, a row in the proposal room, no grant
  eve: MemberWithHome; // no grant, no row
}

/** A House with a proposal room, a master that may propose spaces, and five people in five situations. */
async function world(
  opts: { asha?: 'full' | 'explicit'; mode?: 'ask' | 'allow'; kind?: 'room' | 'private' } = {},
): Promise<World> {
  const asha = await memberWithHome(t.db, { displayName: 'Asha' });
  const ws = asha.workspaceId;
  const fx = await roomWithMaster(t.db, {
    person: asha,
    toolGrant: GRANT,
    private: opts.kind === 'private',
  });
  const person = (displayName: string, isAdmin = false) =>
    memberWithHome(t.db, { workspaceId: ws, displayName, isAdmin });
  const [ben, cleo, dana, eve] = [
    await person('Ben'),
    await person('Cleo'),
    await person('Dana', true),
    await person('Eve'),
  ];
  const grant = (m: MemberWithHome, level: 'full' | 'explicit') =>
    t.db
      .insertInto('house_grant')
      .values({ workspace_id: ws, house_id: fx.houseId, principal_id: m.principalId, level })
      .execute();
  await grant(asha, opts.asha ?? 'full');
  await grant(ben, 'full');
  await grant(cleo, 'explicit');
  for (const m of [cleo, dana]) {
    await t.db
      .insertInto('room_member')
      .values({
        workspace_id: ws,
        room_id: fx.roomId,
        principal_id: m.principalId,
        access: 'direct',
        added_by: asha.principalId,
      })
      .execute();
  }
  await t.db
    .updateTable('workspace')
    .set({ agent_spaces: opts.mode ?? 'ask' })
    .where('id', '=', ws)
    .execute();
  return {
    ws,
    houseId: fx.houseId,
    roomId: fx.roomId,
    masterId: fx.masterAgentId,
    asha,
    ben,
    cleo,
    dana,
    eve,
  };
}

/** A live reply run of the room master for Asha, as the bridge sees it. */
async function runAuth(w: World, over: Partial<RunAuth> = {}): Promise<RunAuth> {
  // One live run per room: end the earlier ones, as a finished turn would.
  await t.db
    .updateTable('run')
    .set({ state: 'completed', token_revoked_at: new Date(), ended_at: new Date() })
    .where('room_id', '=', w.roomId)
    .where('state', 'in', ['starting', 'running'])
    .execute();
  await t.db
    .updateTable('reply_request')
    .set({ state: 'answered' })
    .where('room_id', '=', w.roomId)
    .where('state', 'in', ['running', 'queued'])
    .execute();
  const out = await postMessageCommand(t.db, w.asha.actor, w.roomId, {
    commandKey: key(),
    body: 'set up the rooms',
    addressedIds: [w.masterId],
  });
  const request = out.body.replyRequests[0];
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', request?.id ?? '')
    .executeTakeFirstOrThrow();
  const claimed = await claimRun(t.db, run.id);
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  const auth = await authenticateRunToken(t.db, claimed.token);
  if (!auth) throw new Error('no auth');
  return { ...auth, ...over };
}

const input = (over: Partial<ProposeSpaceInput> = {}): ProposeSpaceInput => ({
  rooms: [
    { name: 'API', purpose: 'The public API', members: ['Ben', 'Cleo'], lead: 'Ben', agents: [] },
    { name: 'Service', purpose: 'The service layer', members: [], agents: [] },
  ],
  ...over,
});

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    if (e instanceof KoinosError) return e.code;
    throw e;
  }
  return 'ok';
};
const counts = async (ws: string) => ({
  houses: Number(
    (
      await t.db
        .selectFrom('house')
        .select((eb) => eb.fn.countAll().as('n'))
        .where('workspace_id', '=', ws)
        .executeTakeFirstOrThrow()
    ).n,
  ),
  rooms: Number(
    (
      await t.db
        .selectFrom('room')
        .select((eb) => eb.fn.countAll().as('n'))
        .where('workspace_id', '=', ws)
        .executeTakeFirstOrThrow()
    ).n,
  ),
});
const events = (roomId: string) =>
  t.db.selectFrom('event').selectAll().where('room_id', '=', roomId).orderBy('seq').execute();

describe('A. ask is the default', () => {
  it('writes a proposed row and no house or room, tells the acting-for person (P2)', async () => {
    const w = await world();
    const before = await counts(w.ws);
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 1);
    expect(out).toMatchObject({
      state: 'proposed',
      fell_back: false,
      house_id: null,
      room_ids: [],
    });
    expect(await counts(w.ws)).toEqual(before);
    const row = await t.db
      .selectFrom('space_proposal')
      .selectAll()
      .where('id', '=', out.proposal_id)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      state: 'proposed',
      proposed_by: w.masterId,
      acting_for_principal_id: w.asha.principalId,
      house_id: w.houseId,
    });
    const ev = (await events(w.roomId)).filter((e) => e.kind === 'space_proposal.proposed');
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      actor_principal_id: w.masterId,
      subject_kind: 'space_proposal',
      subject_id: out.proposal_id,
    });
    const note = await t.db
      .selectFrom('notification')
      .selectAll()
      .where('subject_id', '=', out.proposal_id)
      .execute();
    expect(note).toHaveLength(1);
    expect(note[0]).toMatchObject({
      principal_id: w.asha.principalId,
      priority: 2,
      subject_kind: 'space_proposal',
      room_id: w.roomId,
    });
  });

  it('stores resolved ids only, never the display names', async () => {
    const w = await world();
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 2);
    const row = await t.db
      .selectFrom('space_proposal')
      .select('rooms')
      .where('id', '=', out.proposal_id)
      .executeTakeFirstOrThrow();
    const rooms = row.rooms as { name: string; memberIds: string[]; leadId: string | null }[];
    expect(rooms[0]).toMatchObject({
      name: 'API',
      memberIds: [w.ben.principalId, w.cleo.principalId],
      leadId: w.ben.principalId,
    });
    expect(JSON.stringify(row.rooms)).not.toContain('Ben');
  });
});

describe('B. allow with authority', () => {
  it('creates the rooms at once with the acting-for person as actor and lead', async () => {
    const w = await world({ mode: 'allow' });
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 3);
    expect(out).toMatchObject({ state: 'approved', fell_back: false, house_id: null });
    expect(out.room_ids).toHaveLength(2);
    const [api, service] = await Promise.all(
      out.room_ids.map((id) =>
        t.db.selectFrom('room').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
      ),
    );
    expect(api).toMatchObject({
      name: 'API',
      purpose: 'The public API',
      lead_principal_id: w.ben.principalId,
      space_proposal_id: out.proposal_id,
      house_id: w.houseId,
    });
    expect(service).toMatchObject({ lead_principal_id: w.asha.principalId });
    const first = (await events(api!.id))[0];
    expect(first).toMatchObject({
      seq: '1',
      kind: 'room.created',
      actor_principal_id: w.asha.principalId,
    });
    expect(first!.payload).toMatchObject({ spaceProposalId: out.proposal_id });
    // INV-31: every room has its own new master.
    expect(api!.master_agent_id).not.toBe(w.masterId);
    expect(service!.master_agent_id).not.toBe(api!.master_agent_id);
    const row = await t.db
      .selectFrom('space_proposal')
      .selectAll()
      .where('id', '=', out.proposal_id)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      state: 'approved',
      created_via: 'allow',
      decided_by: w.asha.principalId,
    });
    expect(row.created_room_ids).toEqual(out.room_ids);
    const ev = (await events(w.roomId)).filter((e) => e.kind.startsWith('space_proposal.'));
    expect(ev.map((e) => e.kind)).toEqual(['space_proposal.approved']);
    expect(ev[0]!.actor_principal_id).toBe(w.asha.principalId);
  });

  it('a new House by name makes the acting-for person its admin, when they are a workspace admin', async () => {
    const w = await world({ mode: 'allow' });
    await t.db
      .updateTable('principal')
      .set({ is_admin: true })
      .where('id', '=', w.asha.principalId)
      .execute();
    const auth = await runAuth(w);
    const out = await bridgeProposeSpace(t.db, auth, input({ house_name: 'Backend' }), 4);
    expect(out.state).toBe('approved');
    const house = await t.db
      .selectFrom('house')
      .selectAll()
      .where('id', '=', out.house_id ?? '')
      .executeTakeFirstOrThrow();
    expect(house).toMatchObject({ name: 'Backend', space_proposal_id: out.proposal_id });
    const grants = await t.db
      .selectFrom('house_grant')
      .select(['principal_id', 'level', 'is_admin'])
      .where('house_id', '=', house.id)
      .execute();
    expect(grants).toEqual(
      expect.arrayContaining([
        { principal_id: w.asha.principalId, level: 'full', is_admin: true },
        { principal_id: w.ben.principalId, level: 'explicit', is_admin: false },
        { principal_id: w.cleo.principalId, level: 'explicit', is_admin: false },
      ]),
    );
  });
});

describe('C. allow without authority falls back to ask', () => {
  it('a person with only an explicit grant', async () => {
    const w = await world({ mode: 'allow', asha: 'explicit' });
    const before = await counts(w.ws);
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 5);
    expect(out).toMatchObject({ state: 'proposed', fell_back: true });
    expect(await counts(w.ws)).toEqual(before);
    const note = await t.db
      .selectFrom('notification')
      .select('principal_id')
      .where('subject_id', '=', out.proposal_id)
      .execute();
    expect(note).toEqual([{ principal_id: w.asha.principalId }]);
  });

  it('a new House when the person is not a workspace admin', async () => {
    const w = await world({ mode: 'allow' });
    const before = await counts(w.ws);
    const out = await bridgeProposeSpace(
      t.db,
      await runAuth(w),
      input({ house_name: 'Backend' }),
      6,
    );
    expect(out).toMatchObject({ state: 'proposed', fell_back: true });
    expect(await counts(w.ws)).toEqual(before);
  });
});

describe('D. approve', () => {
  it('an existing House is approved by a full-grant reader, who becomes the lead where none was named', async () => {
    const w = await world();
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 7);
    const dto = await approveSpaceProposalCommand(t.db, w.ben.actor, out.proposal_id, {
      commandKey: key(),
    });
    expect(dto.body).toMatchObject({ state: 'approved', createdVia: 'approval' });
    expect(dto.body.createdRoomIds).toHaveLength(2);
    const service = await t.db
      .selectFrom('room')
      .selectAll()
      .where('id', '=', dto.body.createdRoomIds[1]!)
      .executeTakeFirstOrThrow();
    expect(service.lead_principal_id).toBe(w.ben.principalId);
    expect((await events(service.id))[0]).toMatchObject({
      seq: '1',
      kind: 'room.created',
      actor_principal_id: w.ben.principalId,
    });
    const note = await t.db
      .selectFrom('notification')
      .select('state')
      .where('subject_id', '=', out.proposal_id)
      .executeTakeFirstOrThrow();
    expect(note.state).toBe('resolved');
  });

  it('a new House is approved by a workspace admin, who becomes its admin; named people get explicit grants', async () => {
    const w = await world();
    const out = await bridgeProposeSpace(
      t.db,
      await runAuth(w),
      input({ house_name: 'Backend' }),
      8,
    );
    const dto = await approveSpaceProposalCommand(t.db, w.dana.actor, out.proposal_id, {
      commandKey: key(),
    });
    const houseId = dto.body.createdHouseId ?? '';
    expect(houseId).not.toBe('');
    const grants = await t.db
      .selectFrom('house_grant')
      .select(['principal_id', 'level', 'is_admin'])
      .where('house_id', '=', houseId)
      .execute();
    expect(grants).toEqual(
      expect.arrayContaining([
        { principal_id: w.dana.principalId, level: 'full', is_admin: true },
        { principal_id: w.ben.principalId, level: 'explicit', is_admin: false },
        { principal_id: w.cleo.principalId, level: 'explicit', is_admin: false },
      ]),
    );
    const first = (await events(dto.body.createdRoomIds[0]!))[0];
    expect(first).toMatchObject({ kind: 'room.created', actor_principal_id: w.dana.principalId });
  });
});

describe('E. approver without authority', () => {
  it('an explicit-grant reader gets forbidden and nothing is written; a non-reader gets not_found', async () => {
    const w = await world();
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 9);
    const before = await counts(w.ws);
    expect(
      await code(
        approveSpaceProposalCommand(t.db, w.cleo.actor, out.proposal_id, { commandKey: key() }),
      ),
    ).toBe('forbidden');
    expect(
      await code(
        approveSpaceProposalCommand(t.db, w.eve.actor, out.proposal_id, { commandKey: key() }),
      ),
    ).toBe('not_found');
    expect(await counts(w.ws)).toEqual(before);
    const row = await t.db
      .selectFrom('space_proposal')
      .select('state')
      .where('id', '=', out.proposal_id)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('proposed');
  });

  it('the agent behind the proposal cannot approve it', async () => {
    const w = await world();
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 10);
    const agent = {
      principalId: w.masterId,
      realPrincipalId: w.masterId,
      workspaceId: w.ws,
      kind: 'agent' as const,
      isAdmin: false,
    };
    expect(['forbidden', 'not_found']).toContain(
      await code(approveSpaceProposalCommand(t.db, agent, out.proposal_id, { commandKey: key() })),
    );
  });
});

describe('F. decline', () => {
  it('an authority holder or the acting-for person declines; a later approve is a conflict', async () => {
    const w = await world({ asha: 'explicit' });
    const a = await bridgeProposeSpace(t.db, await runAuth(w), input(), 11);
    const declined = await declineSpaceProposalCommand(t.db, w.asha.actor, a.proposal_id, {
      commandKey: key(),
    });
    expect(declined.body).toMatchObject({ state: 'declined' });
    expect(
      (await events(w.roomId)).some(
        (e) => e.kind === 'space_proposal.declined' && e.actor_principal_id === w.asha.principalId,
      ),
    ).toBe(true);
    const err = await approveSpaceProposalCommand(t.db, w.ben.actor, a.proposal_id, {
      commandKey: key(),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KoinosError);
    expect((err as KoinosError).code).toBe('conflict');
    expect((err as KoinosError).details).toMatchObject({ current: { state: 'declined' } });
    const b = await bridgeProposeSpace(
      t.db,
      await runAuth(w),
      input({ rooms: [{ name: 'Other', purpose: 'p', members: [], agents: [] }] }),
      12,
    );
    expect(
      (await declineSpaceProposalCommand(t.db, w.ben.actor, b.proposal_id, { commandKey: key() }))
        .body.state,
    ).toBe('declined');
  });

  it('a reader with no authority who did not ask gets forbidden', async () => {
    const w = await world();
    const a = await bridgeProposeSpace(t.db, await runAuth(w), input(), 13);
    expect(
      await code(
        declineSpaceProposalCommand(t.db, w.cleo.actor, a.proposal_id, { commandKey: key() }),
      ),
    ).toBe('forbidden');
    expect(
      await code(
        declineSpaceProposalCommand(t.db, w.eve.actor, a.proposal_id, { commandKey: key() }),
      ),
    ).toBe('not_found');
  });
});

describe('G. approve is idempotent (INV-24)', () => {
  it('the same key twice gives the same body and one set of rooms; a new key is a conflict', async () => {
    const w = await world();
    const base = (await counts(w.ws)).rooms;
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 14);
    const k = key();
    const first = await approveSpaceProposalCommand(t.db, w.ben.actor, out.proposal_id, {
      commandKey: k,
    });
    const again = await approveSpaceProposalCommand(t.db, w.ben.actor, out.proposal_id, {
      commandKey: k,
    });
    expect(again.replayed).toBe(true);
    expect(again.body).toEqual(first.body);
    expect((await counts(w.ws)).rooms).toBe(base + 2);
    expect(
      await code(
        approveSpaceProposalCommand(t.db, w.ben.actor, out.proposal_id, { commandKey: key() }),
      ),
    ).toBe('conflict');
  });

  it('two concurrent approves with different keys give one set of rooms and one conflict', async () => {
    const w = await world();
    const base = (await counts(w.ws)).rooms;
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 15);
    const results = await Promise.allSettled([
      approveSpaceProposalCommand(t.db, w.ben.actor, out.proposal_id, { commandKey: key() }),
      approveSpaceProposalCommand(t.db, w.ben.actor, out.proposal_id, { commandKey: key() }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as KoinosError).code).toBe('conflict');
    expect((await counts(w.ws)).rooms).toBe(base + 2);
  });
});

describe('H. structure checks at propose write nothing', () => {
  const bad = async (
    w: World,
    rooms: ProposeSpaceInput['rooms'],
    n: number,
    over: Partial<RunAuth> = {},
  ) => {
    const before = await counts(w.ws);
    const c = await code(bridgeProposeSpace(t.db, await runAuth(w, over), { rooms }, n));
    expect(await counts(w.ws)).toEqual(before);
    const rows = await t.db
      .selectFrom('space_proposal')
      .select('id')
      .where('workspace_id', '=', w.ws)
      .execute();
    return { c, proposals: rows.length };
  };
  const room = (over: Partial<ProposeSpaceInput['rooms'][number]>): ProposeSpaceInput['rooms'] => [
    { name: 'X', purpose: 'p', members: [], agents: [], ...over },
  ];

  it('a name that is not a reader of the room, an ambiguous name and a lead outside the members', async () => {
    const w = await world();
    expect(await bad(w, room({ members: ['Eve'] }), 20)).toEqual({
      c: 'validation_failed',
      proposals: 0,
    });
    expect(await bad(w, room({ members: ['Nobody'] }), 21)).toEqual({
      c: 'validation_failed',
      proposals: 0,
    });
    expect(await bad(w, room({ members: ['Ben'], lead: 'Cleo' }), 22)).toEqual({
      c: 'validation_failed',
      proposals: 0,
    });
    const twin = await memberWithHome(t.db, { workspaceId: w.ws, displayName: 'Ben' });
    await t.db
      .insertInto('room_member')
      .values({
        workspace_id: w.ws,
        room_id: w.roomId,
        principal_id: twin.principalId,
        access: 'direct',
        added_by: w.asha.principalId,
      })
      .execute();
    expect(await bad(w, room({ members: ['ben'] }), 23)).toEqual({
      c: 'validation_failed',
      proposals: 0,
    });
  });

  it('an existing-House member without a grant', async () => {
    const w = await world();
    const loner = await memberWithHome(t.db, { workspaceId: w.ws, displayName: 'Loner' });
    await t.db
      .insertInto('room_member')
      .values({
        workspace_id: w.ws,
        room_id: w.roomId,
        principal_id: loner.principalId,
        access: 'direct',
        added_by: w.asha.principalId,
      })
      .execute();
    expect(await bad(w, room({ members: ['Loner'] }), 24)).toEqual({
      c: 'validation_failed',
      proposals: 0,
    });
  });

  it('a personal or retired agent, and a private proposal room', async () => {
    const w = await world();
    for (const [name, template, scope, status] of [
      ['Pia', 'personal', 'room', 'ready'],
      ['Ret', 'worker', 'room', 'retired'],
    ] as const) {
      const a = await t.db
        .insertInto('principal')
        .values({ workspace_id: w.ws, kind: 'agent', display_name: name })
        .returning('id')
        .executeTakeFirstOrThrow();
      await t.db
        .insertInto('agent_definition')
        .values({
          workspace_id: w.ws,
          principal_id: a.id,
          version: 1,
          kind: 'specialist',
          template_key: template,
          scope,
          room_id: scope === 'room' ? w.roomId : null,
          task_id: null,
          model_route: 'turns.default',
          tool_grant: ['get'],
          system_prompt: 'p',
          status,
        })
        .execute();
      await t.db
        .insertInto('room_member')
        .values({
          workspace_id: w.ws,
          room_id: w.roomId,
          principal_id: a.id,
          access: 'direct',
          added_by: w.asha.principalId,
        })
        .execute();
      expect((await bad(w, room({ agents: [name] }), 25)).c).toBe('validation_failed');
    }
    const p = await world({ kind: 'private' });
    expect(await bad(p, room({}), 26)).toEqual({ c: 'validation_failed', proposals: 0 });
  });

  it('a read-only run and a grant without the tool are forbidden', async () => {
    const w = await world();
    expect((await bad(w, room({}), 27, { readOnly: true })).c).toBe('forbidden');
    expect((await bad(w, room({}), 28, { toolGrant: ['get', 'reply'] })).c).toBe('forbidden');
  });
});

describe('I. revalidation at approve', () => {
  it('a member whose grant was revoked after the proposal makes approve fail and the proposal stays proposed', async () => {
    const w = await world();
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 30);
    await t.db
      .deleteFrom('house_grant')
      .where('house_id', '=', w.houseId)
      .where('principal_id', '=', w.cleo.principalId)
      .execute();
    const before = await counts(w.ws);
    expect(
      await code(
        approveSpaceProposalCommand(t.db, w.ben.actor, out.proposal_id, { commandKey: key() }),
      ),
    ).toBe('validation_failed');
    expect(await counts(w.ws)).toEqual(before);
    const row = await t.db
      .selectFrom('space_proposal')
      .select('state')
      .where('id', '=', out.proposal_id)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('proposed');
  });

  it('a member who left the proposal room is no longer addable', async () => {
    const w = await world();
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 31);
    await t.db
      .deleteFrom('room_member')
      .where('room_id', '=', w.roomId)
      .where('principal_id', '=', w.cleo.principalId)
      .execute();
    expect(
      await code(
        approveSpaceProposalCommand(t.db, w.ben.actor, out.proposal_id, { commandKey: key() }),
      ),
    ).toBe('validation_failed');
  });
});

describe('J. I-1 is unchanged', () => {
  it('readers of every created room are readers of the proposal room, for an existing and a new House', async () => {
    const w = await world();
    const existing = await bridgeProposeSpace(t.db, await runAuth(w), input(), 40);
    const a = await approveSpaceProposalCommand(t.db, w.ben.actor, existing.proposal_id, {
      commandKey: key(),
    });
    const fresh = await bridgeProposeSpace(
      t.db,
      await runAuth(w),
      input({ house_name: 'Backend' }),
      41,
    );
    const b = await approveSpaceProposalCommand(t.db, w.dana.actor, fresh.proposal_id, {
      commandKey: key(),
    });
    const proposalReaders = new Set(await listRoomReaders(t.db, w.ws, w.roomId));
    for (const id of [...a.body.createdRoomIds, ...b.body.createdRoomIds]) {
      const room = await t.db
        .selectFrom('room')
        .select('master_agent_id')
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      const readers = (await listRoomReaders(t.db, w.ws, id)).filter(
        (p) => p !== room.master_agent_id,
      );
      expect(readers.length).toBeGreaterThan(0);
      for (const p of readers) expect(proposalReaders.has(p)).toBe(true);
    }
  });
});

describe('K. replay and generation (INV-22, INV-24)', () => {
  it('the same call id gives one proposal; in allow mode one set of rooms', async () => {
    const w = await world({ mode: 'allow' });
    const base = (await counts(w.ws)).rooms;
    const auth = await runAuth(w);
    const a = await bridgeProposeSpace(t.db, auth, input(), 50);
    const b = await bridgeProposeSpace(t.db, auth, input(), 50);
    expect(b).toEqual(a);
    expect((await counts(w.ws)).rooms).toBe(base + 2);
  });

  it('a stale control generation writes nothing', async () => {
    const w = await world();
    const auth = await runAuth(w);
    await t.db
      .updateTable('room')
      .set({ control_generation: 7 })
      .where('id', '=', w.roomId)
      .execute();
    expect(await code(bridgeProposeSpace(t.db, auth, input(), 51))).toBe('stale_generation');
    const rows = await t.db
      .selectFrom('space_proposal')
      .select('id')
      .where('workspace_id', '=', w.ws)
      .execute();
    expect(rows).toEqual([]);
  });
});

describe('M. the workspace setting', () => {
  it('defaults to ask, is set by an admin only, and a replay returns the same result', async () => {
    const w = await world();
    expect(await getWorkspaceSettings(t.db, w.asha.actor)).toEqual({ agentSpaces: 'ask' });
    expect(
      await code(
        putWorkspaceSettingsCommand(t.db, w.asha.actor, {
          commandKey: key(),
          agentSpaces: 'allow',
        }),
      ),
    ).toBe('forbidden');
    const k = key();
    const set = await putWorkspaceSettingsCommand(t.db, w.dana.actor, {
      commandKey: k,
      agentSpaces: 'allow',
    });
    expect(set.body).toEqual({ agentSpaces: 'allow' });
    expect(await getWorkspaceSettings(t.db, w.asha.actor)).toEqual({ agentSpaces: 'allow' });
    const again = await putWorkspaceSettingsCommand(t.db, w.dana.actor, {
      commandKey: k,
      agentSpaces: 'allow',
    });
    expect(again.replayed).toBe(true);
  });
});

describe('O. listing the proposals of a room', () => {
  it('viewerCan follows the viewer, and a non-reader gets not_found', async () => {
    const w = await world({ asha: 'explicit' });
    const out = await bridgeProposeSpace(t.db, await runAuth(w), input(), 60);
    const as = async (who: MemberWithHome): Promise<SpaceProposalDto> => {
      const list = await listRoomSpaceProposals(t.db, who.actor, w.roomId);
      expect(list).toHaveLength(1);
      return list[0]!;
    };
    expect((await as(w.ben)).viewerCan).toEqual({ approve: true, decline: true });
    expect((await as(w.asha)).viewerCan).toEqual({ approve: false, decline: true });
    expect((await as(w.cleo)).viewerCan).toEqual({ approve: false, decline: false });
    const card = await as(w.ben);
    expect(card).toMatchObject({
      id: out.proposal_id,
      state: 'proposed',
      proposedBy: { id: w.masterId },
      actingFor: { id: w.asha.principalId },
      house: { isNew: false },
    });
    expect(card.rooms[0]).toMatchObject({ name: 'API', lead: { id: w.ben.principalId } });
    expect(await code(listRoomSpaceProposals(t.db, w.eve.actor, w.roomId))).toBe('not_found');
  });
});
