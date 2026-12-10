import { HandoffDto, RoomDto } from '@koinos/contracts';
import { sendRoom, type SendRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let r: SendRoom;
const sess: Record<string, string> = {};

beforeAll(async () => {
  s = await startApp();
  r = await sendRoom(s.t.db, { installation: true });
  for (const [k, m] of Object.entries({ lead: r.lead, editor: r.editor, member: r.member })) {
    sess[k] = await sessionFor(s.t, m);
  }
});
afterAll(async () => {
  await s.close();
});

const room = async (who: string) =>
  RoomDto.parse((await api(s.app, 'GET', `/rooms/${r.roomId}`, { session: sess[who]! })).body);

describe('viewer fields the control UI reads (10 §4.5)', () => {
  it('give every button from the server: room, offer, lease and the offer screen', async () => {
    const before = await room('lead');
    expect(before.viewerCan).toEqual({ offerControl: true, control: true });
    expect((await room('editor')).viewerCan).toEqual({ offerControl: false, control: false });

    const offered = await api(s.app, 'POST', '/handoffs', {
      session: sess.lead!,
      body: {
        commandKey: commandKey(),
        kind: 'lease',
        roomId: r.roomId,
        toPrincipalId: r.editor.principalId,
        expectedGeneration: before.controlGeneration,
      },
    });
    expect(offered.status).toBe(201);
    const h = HandoffDto.parse(offered.body);
    // The command response has no viewer context: every flag is false, so clients reload.
    expect(Object.values(h.viewerCan)).toEqual([false, false, false, false, false]);
    expect(h.expectedGeneration).toBe(before.controlGeneration);

    const lead = await room('lead');
    expect(lead.viewerCan.offerControl).toBe(false);
    expect(lead.openHandoff?.viewerCan).toMatchObject({ cancel: true, accept: false });
    expect((await room('editor')).openHandoff?.viewerCan).toMatchObject({
      accept: true,
      decline: true,
      cancel: false,
    });
    const bystander = await room('member');
    expect(bystander.openHandoff?.viewerCan).toEqual({
      accept: false,
      decline: false,
      cancel: false,
      return: false,
      revoke: false,
    });

    const accepted = await api(s.app, 'POST', `/handoffs/${h.id}/accept`, {
      session: sess.editor!,
      body: { commandKey: commandKey(), expectedGeneration: h.expectedGeneration },
    });
    expect(accepted.status).toBe(200);

    const holder = await room('editor');
    expect(holder.viewerCan.control).toBe(true);
    expect(holder.controller?.id).toBe(r.editor.principalId);
    expect(holder.openHandoff?.viewerCan).toMatchObject({ return: true, accept: false });
    const owner = await room('lead');
    expect(owner.viewerCan).toEqual({ offerControl: false, control: false });
    expect(owner.openHandoff?.viewerCan).toMatchObject({ revoke: true, return: false });
    const page = HandoffDto.parse(
      (await api(s.app, 'GET', `/handoffs/${h.id}`, { session: sess.lead! })).body,
    );
    expect(page.viewerCan.revoke).toBe(true);
  });
});
