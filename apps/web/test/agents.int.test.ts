import { AgentDto, AgentTemplatesDto, RoomAgentsDto } from '@koinos/contracts';
import { houseWith, type HouseFixture } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let f: HouseFixture;
const sessions: Record<string, string> = {};

beforeAll(async () => {
  s = await startApp({ selectableRoutes: ['turns.default'] });
  f = await houseWith(s.t.db);
  for (const k of ['admin', 'houseAdmin', 'full', 'explicit'] as const) {
    sessions[k] = await sessionFor(s.t, f[k]);
  }
});
afterAll(async () => {
  await s.close();
});

const role = (over: object = {}) => ({
  commandKey: commandKey(),
  templateKey: 'worker',
  name: 'Wren',
  duty: 'Build the form.',
  toolGrant: ['get', 'reply'],
  accepts: ['work'],
  modelRoute: 'turns.default',
  ...over,
});

describe('agent routes (S15)', () => {
  it('GET /agent-templates lists worker and reviewer maxima and the selectable routes', async () => {
    const res = await api(s.app, 'GET', '/agent-templates', { session: sessions.houseAdmin! });
    const dto = AgentTemplatesDto.parse(res.body);
    expect(dto.templates.map((t) => t.key)).toEqual(['worker', 'reviewer']);
    expect(dto.routes).toEqual(['turns.default']);
  });

  it('a House admin adds a House agent; edit, set rooms and retire follow the viewer flags', async () => {
    const made = await api(s.app, 'POST', `/houses/${f.houseId}/agents`, {
      session: sessions.houseAdmin!,
      body: role({ roomIds: [f.room.id] }),
    });
    expect(made.status).toBe(201);
    const agent = AgentDto.parse(made.body);
    expect(agent).toMatchObject({ scope: 'house', viewerCan: { edit: true, setRooms: true } });
    const house = await api(s.app, 'GET', `/houses/${f.houseId}`, {
      session: sessions.houseAdmin!,
    });
    expect((house.body as { agents: unknown[] }).agents).toHaveLength(1);
    const list = RoomAgentsDto.parse(
      (await api(s.app, 'GET', `/rooms/${f.room.id}/agents`, { session: sessions.houseAdmin! }))
        .body,
    );
    expect(list.items.map((a) => a.principal.id)).toContain(agent.principal.id);
    const bad = await api(s.app, 'POST', `/houses/${f.houseId}/agents`, {
      session: sessions.houseAdmin!,
      body: role({ modelRoute: 'turns.savant', roomIds: [] }),
    });
    expect(errorCode(bad)).toBe('validation_failed');
    const denied = await api(s.app, 'PATCH', `/agents/${agent.principal.id}`, {
      session: sessions.explicit!,
      body: { commandKey: commandKey(), version: 1, name: 'No' },
    });
    expect([403, 404]).toContain(denied.status);
    const patched = await api(s.app, 'PATCH', `/agents/${agent.principal.id}`, {
      session: sessions.houseAdmin!,
      body: { commandKey: commandKey(), version: 1, duty: 'Updated.' },
    });
    expect(AgentDto.parse(patched.body).version).toBe(2);
    const retired = await api(s.app, 'POST', `/agents/${agent.principal.id}/retire`, {
      session: sessions.houseAdmin!,
      body: { commandKey: commandKey() },
    });
    expect(AgentDto.parse(retired.body).status).toBe('retired');
  });
});
