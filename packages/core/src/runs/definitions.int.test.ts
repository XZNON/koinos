import type { AgentDefinitionFile } from '@koinos/contracts';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster, taskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { DEFAULT_AGENTS_DIR, loadAgentTemplates, syncAgentDefinitions } from './definitions.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

const versions = async (principalId: string): Promise<number[]> =>
  (
    await t.db
      .selectFrom('agent_definition')
      .select('version')
      .where('principal_id', '=', principalId)
      .orderBy('version')
      .execute()
  ).map((r) => r.version);

describe('agent definitions from YAML', () => {
  it('the repository templates parse', () => {
    const files = loadAgentTemplates(DEFAULT_AGENTS_DIR);
    expect(files.map((f) => f.kind).sort()).toEqual([
      'personal',
      'room_master',
      'specialist',
      'specialist',
      'specialist',
    ]);
    expect(
      files
        .filter((f) => f.kind === 'specialist')
        .map((f) => f.team)
        .sort(),
    ).toEqual(['backend', 'frontend', 'qa']);
    expect(files.find((f) => f.kind === 'specialist' && f.team === 'qa')).toMatchObject({
      team: 'qa',
      accepts: ['verify'],
    });
  });

  it('an unchanged YAML file creates no new version; a changed prompt creates version + 1', async () => {
    const f = await roomWithMaster(t.db);
    const master = loadAgentTemplates(DEFAULT_AGENTS_DIR).find((x) => x.kind === 'room_master');
    if (!master) throw new Error('template');
    // The fixture’s definition differs from the template once, so the first sync adds version 2.
    await syncAgentDefinitions(t.db, [master]);
    expect(await versions(f.masterAgentId)).toEqual([1, 2]);
    expect(await syncAgentDefinitions(t.db, [master])).toBe(0);
    expect(await versions(f.masterAgentId)).toEqual([1, 2]);
    const changed: AgentDefinitionFile = {
      ...master,
      system_prompt: `${master.system_prompt}\nBe kind.`,
    };
    await syncAgentDefinitions(t.db, [changed]);
    expect(await versions(f.masterAgentId)).toEqual([1, 2, 3]);
  });

  it('the QA template changes only agents of its kind and team', async () => {
    const f = await taskRoom(t.db);
    const qa = loadAgentTemplates(DEFAULT_AGENTS_DIR).find(
      (x) => x.kind === 'specialist' && x.team === 'qa',
    );
    if (!qa) throw new Error('template');
    await syncAgentDefinitions(t.db, [qa]);
    expect(await versions(f.qaAgentId)).toEqual([1, 2]);
    expect(await versions(f.devAgentId)).toEqual([1]);
    expect(await versions(f.masterAgentId)).toEqual([1]);
    expect(await syncAgentDefinitions(t.db, [qa])).toBe(0);
  });

  it('a run pins the version current at its creation', async () => {
    const f = await roomWithMaster(t.db);
    const master = loadAgentTemplates(DEFAULT_AGENTS_DIR).find((x) => x.kind === 'room_master');
    if (!master) throw new Error('template');
    await syncAgentDefinitions(t.db, [master]);
    const out = await postMessageCommand(t.db, f.person.actor, f.roomId, {
      commandKey: key(),
      body: 'hi',
      addressedIds: [f.masterAgentId],
    });
    const run = await t.db
      .selectFrom('run')
      .select('agent_definition_id')
      .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
      .executeTakeFirstOrThrow();
    const pinned = await t.db
      .selectFrom('agent_definition')
      .select('version')
      .where('id', '=', run.agent_definition_id)
      .executeTakeFirstOrThrow();
    expect(pinned.version).toBe(2);
    // A later edit does not change the pinned run.
    await syncAgentDefinitions(t.db, [{ ...master, direction: 'Changed.' }]);
    const still = await t.db
      .selectFrom('run')
      .select('agent_definition_id')
      .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
      .executeTakeFirstOrThrow();
    expect(still.agent_definition_id).toBe(run.agent_definition_id);
  });
});
