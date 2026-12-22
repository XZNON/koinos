import { memberWithHome, personWithPat, roomWithMaster } from '@koinos/testkit';
import {
  claimedRun,
  createTestDb,
  startWebApp,
  type TestDb,
  type WebApp,
} from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool, rpc } from './helpers.js';

let t: TestDb;
let web: WebApp;
beforeAll(async () => {
  t = await createTestDb();
  web = await startWebApp(t);
});
afterAll(async () => {
  await web.close();
  await t.destroy();
});

type Res = Awaited<ReturnType<typeof callTool>>;
const sc = (r: Res) => r.body.result?.structuredContent;
const code = (r: Res) => sc(r)?.error?.code;
const GRANT = ['get', 'reply', 'propose_space'];
const args = { rooms: [{ name: 'API', purpose: 'The public API' }] };

async function setup(mode: 'ask' | 'allow') {
  const person = await memberWithHome(t.db, { displayName: 'Asha' });
  const fx = await roomWithMaster(t.db, { person, toolGrant: GRANT });
  await t.db
    .insertInto('house_grant')
    .values({
      workspace_id: fx.workspaceId,
      house_id: fx.houseId,
      principal_id: person.principalId,
      level: 'full',
    })
    .execute();
  await t.db
    .updateTable('workspace')
    .set({ agent_spaces: mode })
    .where('id', '=', fx.workspaceId)
    .execute();
  return fx;
}

describe('propose_space over MCP', () => {
  it('K. a run token lists the tool and a replayed JSON-RPC id makes one proposal', async () => {
    const fx = await setup('allow');
    const run = await claimedRun(t.db, { fixture: fx });
    const tools = await rpc(web.url, run.token, 'tools/list');
    expect((tools.body.result?.tools ?? []).map((x) => x.name)).toContain('propose_space');
    const a = await callTool(web.url, run.token, 'propose_space', args, 900);
    const b = await callTool(web.url, run.token, 'propose_space', args, 900);
    expect(code(a)).toBeUndefined();
    expect(sc(a)).toMatchObject({ state: 'approved', fell_back: false });
    expect(sc(b)).toEqual(sc(a));
    const rows = await t.db
      .selectFrom('space_proposal')
      .select('id')
      .where('workspace_id', '=', fx.workspaceId)
      .execute();
    expect(rows).toHaveLength(1);
  });

  it('K. a stale control generation is stale_generation and writes nothing', async () => {
    const fx = await setup('ask');
    const run = await claimedRun(t.db, { fixture: fx });
    await t.db
      .updateTable('room')
      .set({ control_generation: 9 })
      .where('id', '=', fx.roomId)
      .execute();
    expect(code(await callTool(web.url, run.token, 'propose_space', args, 901))).toBe(
      'stale_generation',
    );
    expect(
      await t.db
        .selectFrom('space_proposal')
        .select('id')
        .where('workspace_id', '=', fx.workspaceId)
        .execute(),
    ).toEqual([]);
  });

  it('L. a PAT proposes where the person may post; in allow mode their own authority decides', async () => {
    const fx = await setup('allow');
    const pat = await personWithPat(t.db, { person: fx.person });
    const out = await callTool(web.url, pat.token, 'propose_space', {
      command_key: 'abcdefgh-pat1',
      room_id: fx.roomId,
      ...args,
    });
    expect(code(out)).toBeUndefined();
    expect(sc(out)).toMatchObject({ state: 'approved' });
    const room = await t.db
      .selectFrom('room')
      .select(['lead_principal_id', 'purpose'])
      .where('id', '=', String((sc(out)?.room_ids as string[])[0]))
      .executeTakeFirstOrThrow();
    expect(room).toEqual({ lead_principal_id: fx.person.principalId, purpose: 'The public API' });
    const row = await t.db
      .selectFrom('space_proposal')
      .select('proposed_by')
      .where('id', '=', String(sc(out)?.proposal_id))
      .executeTakeFirstOrThrow();
    expect(row.proposed_by).toBe(pat.agentId);
    const stranger = await memberWithHome(t.db, { workspaceId: fx.workspaceId });
    const sp = await personWithPat(t.db, { person: stranger });
    expect(['not_found', 'forbidden']).toContain(
      code(
        await callTool(web.url, sp.token, 'propose_space', {
          command_key: 'abcdefgh-pat2',
          room_id: fx.roomId,
          ...args,
        }),
      ),
    );
  });
});
