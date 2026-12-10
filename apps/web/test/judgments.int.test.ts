import { decisionRooms } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
beforeAll(async () => {
  s = await startApp();
});
afterAll(async () => {
  await s.close();
});

/** A shown judgment in the Frontend room, written as the worker would. */
async function shownJudgment(roomId: string, workspaceId: string): Promise<string> {
  const subjectId = crypto.randomUUID();
  const row = await s.t.db
    .insertInto('judgment')
    .values({
      workspace_id: workspaceId,
      room_id: roomId,
      op: 'conflict_warning',
      op_version: 1,
      subject_kind: 'task',
      subject_id: subjectId,
      input_digest: Buffer.from(subjectId),
      model_route: 'judgments.default',
      state: 'decided',
      output: JSON.stringify({ label: 'conflicts', p: 0.99, shown: true }),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

const dismiss = (session: string, id: string, extra: { noCsrf?: boolean } = {}) =>
  api(s.app, 'POST', `/judgments/${id}/dismiss`, {
    session,
    ...extra,
    body: { commandKey: commandKey() },
  });

describe('POST /judgments/:id/dismiss', () => {
  it('a reader dismisses with a cookie and CSRF (204, then 204 again); no CSRF is 403; a non-reader is 404', async () => {
    const r = await decisionRooms(s.t.db);
    const id = await shownJudgment(r.frontendId, r.workspaceId);
    const lead = await sessionFor(s.t, r.lead);
    const noCsrf = await dismiss(lead, id, { noCsrf: true });
    expect(noCsrf.status).toBe(403);
    expect((await dismiss(await sessionFor(s.t, r.outsider), id)).status).toBe(404);
    expect((await dismiss(lead, id)).status).toBe(204);
    expect((await dismiss(await sessionFor(s.t, r.editor), id)).status).toBe(204);
    const events = await s.t.db
      .selectFrom('event')
      .select('id')
      .where('kind', '=', 'judgment.dismissed')
      .where('room_id', '=', r.frontendId)
      .execute();
    expect(events).toHaveLength(1);
  });
});
