import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTaskCommand } from '@koinos/core';
import { personWithPat, taskRoom } from '@koinos/testkit';
import { createTestDb, startWebApp, type TestDb, type WebApp } from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

describe('S11b accept: Claude Code lists tools, claims, renews', () => {
  it('an MCP client with a PAT claims, renews, checkpoints and reports', async () => {
    const r = await taskRoom(t.db);
    const pat = await personWithPat(t.db, { person: r.person });
    const room = await t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow();
    const task = (
      await createTaskCommand(t.db, r.person.actor, r.roomId, {
        commandKey: key(),
        controlGeneration: room.control_generation,
        kind: 'work',
        title: 'Fix it',
        brief: 'Fix the form',
        expectedResult: 'A fixed form',
        completionRequires: ['work'],
        dependsOn: [],
      })
    ).body;
    const client = new Client({ name: 'claude-code', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${web.url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${pat.token}` } },
      }),
    );
    try {
      const names = (await client.listTools()).tools.map((x) => x.name);
      expect(names).toEqual(
        expect.arrayContaining([
          'get',
          'reply',
          'claim_task',
          'renew_lease',
          'release_task',
          'checkpoint',
          'report',
          'request_input',
        ]),
      );
      const call = async (name: string, args: Record<string, unknown>) =>
        (await client.callTool({ name, arguments: { command_key: key(), ...args } })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown> & { error?: { code: string } };
        };
      const claimed = await call('claim_task', { task_id: task.id });
      expect(claimed.isError).toBeFalsy();
      expect(claimed.structuredContent?.attempt_no).toBe(1);
      const renewed = await call('renew_lease', { task_id: task.id, attempt_no: 1 });
      expect(renewed.structuredContent?.lease_expires_at).toEqual(expect.any(String));
      expect(
        (
          await call('checkpoint', {
            task_id: task.id,
            attempt_no: 1,
            completed_steps: ['x'],
            next_step: 'y',
          })
        ).isError,
      ).toBeFalsy();
      const reported = await call('report', {
        task_id: task.id,
        attempt_no: 1,
        summary: 'Fixed',
      });
      expect(reported.structuredContent?.task_status).toBe('done');
      const again = await call('renew_lease', { task_id: task.id, attempt_no: 1 });
      expect(again.structuredContent?.error?.code).toBe('fenced');
    } finally {
      await client.close();
    }
  });
});
