import { createJiraConnector } from '@koinos/connectors';
import { ActionDto } from '@koinos/contracts';
import { FaultStore, connectorRegistry } from '@koinos/core';
import type { Db } from '@koinos/db';
import { expect } from 'vitest';
import { startForgeApp, type ForgeTestApp, type Jira, type Signer } from './forge-helpers.js';
import { api, commandKey, sessionFor } from './helpers.js';

// Structural stand-ins for the testkit (apps/web helpers may not import it); test files pass the real one.
interface Member {
  principalId: string;
  userAccountId: string;
  workspaceId: string;
  homeRoomId: string;
}
export interface SendRoom {
  workspaceId: string;
  roomId: string;
  lead: Member;
  publisher: Member;
  member: Member;
  cloudId: string | null;
  installationId: string | null;
  publisherAccountId: string;
}
export interface FakeJira extends Jira {
  setIssue(key: string, issue: { summary: string; status: string; statusCategory: string }): void;
  posts(): number;
  failComments(status: number | null): void;
}
export interface Testkit {
  TEST_APP_ID: string;
  createFitSigner(): Promise<Signer>;
  startFakeJira(): Promise<FakeJira>;
  sendRoom(db: Db, o: { installation: boolean }): Promise<SendRoom>;
}

export interface DemoKit {
  tk: Testkit;
  s: ForgeTestApp;
  jira: FakeJira;
  faults: FaultStore;
  registry: ReturnType<typeof connectorRegistry>;
}

/** A forge-capable app with demo mode allowed and a connector that shares its fault store. */
export async function startDemoKit(
  tk: Testkit,
  options: { demoModeAllowed?: boolean } = {},
  t?: ForgeTestApp['t'],
): Promise<DemoKit> {
  const jira = await tk.startFakeJira();
  jira.setIssue('CKO-1', { summary: 'Demo', status: 'Open', statusCategory: 'new' });
  const faults = new FaultStore();
  const registry = connectorRegistry([createJiraConnector({ replyFilter: faults.filter })]);
  const s = await startForgeApp(
    { signer: await tk.createFitSigner(), jira, appId: tk.TEST_APP_ID },
    { connectors: registry, faults, demoModeAllowed: options.demoModeAllowed ?? true },
    t,
  );
  return { tk, s, jira, faults, registry };
}

export interface DemoRoom {
  r: SendRoom;
  /** The real admin: the room lead and the publisher (both are admins in this workspace). */
  ben: { principalId: string; homeRoomId: string };
  casey: { principalId: string; homeRoomId: string };
}

async function persona(db: Db, r: SendRoom, name: string): Promise<DemoRoom['ben']> {
  const p = await db
    .insertInto('principal')
    .values({
      workspace_id: r.workspaceId,
      kind: 'user',
      display_name: name,
      simulated: true,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const home = await db
    .insertInto('room')
    .values({ workspace_id: r.workspaceId, kind: 'home', name: 'Home', owner_principal_id: p.id })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('room_member')
    .values([
      {
        workspace_id: r.workspaceId,
        room_id: home.id,
        principal_id: p.id,
        access: 'direct' as const,
        added_by: p.id,
      },
      {
        workspace_id: r.workspaceId,
        room_id: r.roomId,
        principal_id: p.id,
        access: 'direct' as const,
        roles: ['editor'],
        added_by: r.lead.principalId,
      },
    ])
    .execute();
  return { principalId: p.id, homeRoomId: home.id };
}

/** A send room whose workspace is a demo workspace with Ben and Casey; lead and publisher are admins. */
export async function demoRoom(
  tk: Testkit,
  db: Db,
  options: { demoMode?: boolean } = {},
): Promise<DemoRoom> {
  const r = await tk.sendRoom(db, { installation: true });
  await db
    .updateTable('principal')
    .set({ is_admin: true })
    .where('id', 'in', [r.lead.principalId, r.publisher.principalId])
    .execute();
  const demoMode = options.demoMode ?? true;
  if (demoMode) {
    await db
      .updateTable('workspace')
      .set({ demo_mode: true })
      .where('id', '=', r.workspaceId)
      .execute();
    return { r, ben: await persona(db, r, 'Ben'), casey: await persona(db, r, 'Casey') };
  }
  return {
    r,
    ben: { principalId: '', homeRoomId: '' },
    casey: { principalId: '', homeRoomId: '' },
  };
}

export const fitFor = (r: SendRoom) => ({
  installationId: r.installationId!,
  accountId: r.publisherAccountId,
});

export interface ProposedSend {
  action: ActionDto;
  approvalId: string;
}

/** A draft, a proposed send by the lead (cookie) and the real publisher's approval (FIT). */
export async function approvedSend(kit: DemoKit, r: SendRoom): Promise<ProposedSend> {
  const { s } = kit;
  const lead = await sessionFor(s.t, r.lead);
  const room = await s.t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const gen = room.control_generation;
  const art = await api(s.app, 'POST', `/rooms/${r.roomId}/artifacts`, {
    session: lead,
    body: { commandKey: commandKey(), controlGeneration: gen, title: 'T', body: 'Hello team' },
  });
  expect(art.status).toBe(201);
  const proposed = await api(
    s.app,
    'POST',
    `/artifacts/${(art.body as { id: string }).id}/actions`,
    {
      session: lead,
      body: {
        commandKey: commandKey(),
        controlGeneration: gen,
        connector: 'jira',
        operation: 'comment.create',
        target: { issueKey: 'CKO-1' },
        audience: { issue: true },
      },
    },
  );
  expect(proposed.status).toBe(201);
  const action = ActionDto.parse(proposed.body);
  const approve = await s.fit('POST', `/api/v1/actions/${action.id}/approve`, {
    fit: fitFor(r),
    body: {
      commandKey: commandKey(),
      artifactRevisionId: action.artifactRevisionId,
      target: action.target,
      audience: action.audience,
    },
  });
  expect(approve.status).toBe(201);
  return { action, approvalId: (approve.body as { id: string }).id };
}
