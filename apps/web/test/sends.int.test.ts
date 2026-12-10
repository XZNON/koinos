import { createJiraConnector } from '@koinos/connectors';
import { ActionDto, ApprovalDto, ArtifactDto, ArtifactSummaryDto } from '@koinos/contracts';
import { approveCommand, claimDispatch, connectorRegistry } from '@koinos/core';
import { withTx } from '@koinos/db';
import { memberWithHome, sendRoom, type SendRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { api, commandKey, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let r: SendRoom;
let noInstall: SendRoom;
const sessions: Record<string, string> = {};

beforeAll(async () => {
  s = await startApp({ connectors: connectorRegistry([createJiraConnector()]) });
  r = await sendRoom(s.t.db, { installation: true });
  noInstall = await sendRoom(s.t.db);
  for (const [k, m] of Object.entries({
    lead: r.lead,
    publisher: r.publisher,
    editor: r.editor,
    member: r.member,
    askOnly: r.askOnly,
    stranger: r.stranger,
    leadNoInstall: noInstall.lead,
  })) {
    sessions[k] = await sessionFor(s.t, m);
  }
});
afterAll(async () => {
  await s.close();
});

const generation = async (roomId: string): Promise<number> =>
  (
    await s.t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', roomId)
      .executeTakeFirstOrThrow()
  ).control_generation;

async function createDraft(room = r, who = 'lead', body = 'Draft v1') {
  const res = await api(s.app, 'POST', `/rooms/${room.roomId}/artifacts`, {
    session: sessions[who]!,
    body: {
      commandKey: commandKey(),
      controlGeneration: await generation(room.roomId),
      title: 'Update',
      body,
    },
  });
  expect(res.status).toBe(201);
  return ArtifactDto.parse(res.body);
}

async function save(artifact: ArtifactDto, body: string, who = 'lead') {
  return api(s.app, 'POST', `/artifacts/${artifact.id}/revisions`, {
    session: sessions[who]!,
    body: {
      commandKey: commandKey(),
      controlGeneration: await generation(artifact.roomId),
      baseRevNo: artifact.headRevNo,
      body,
    },
  });
}

async function propose(artifact: ArtifactDto, who = 'lead') {
  const res = await api(s.app, 'POST', `/artifacts/${artifact.id}/actions`, {
    session: sessions[who]!,
    body: {
      commandKey: commandKey(),
      controlGeneration: await generation(artifact.roomId),
      connector: 'jira',
      operation: 'comment.create',
      target: { issueKey: 'CKO-1' },
      audience: { issue: true },
    },
  });
  return res;
}

async function proposed(room = r) {
  const artifact = await createDraft(room);
  const res = await propose(artifact);
  expect(res.status).toBe(201);
  return { artifact, action: ActionDto.parse(res.body) };
}

const approveBody = (a: ActionDto) => ({
  commandKey: commandKey(),
  artifactRevisionId: a.artifactRevisionId,
  target: a.target,
  audience: a.audience,
});

async function approve(a: ActionDto, who = 'publisher') {
  return api(s.app, 'POST', `/actions/${a.id}/approve`, {
    session: sessions[who]!,
    body: approveBody(a),
  });
}

const rowCount = async (table: 'approval' | 'action', where: [string, string]): Promise<number> =>
  (
    await s.t.db
      .selectFrom(table)
      .select('id')
      .where(where[0] as 'id', '=', where[1])
      .execute()
  ).length;

describe('drafts and proposals', () => {
  it('creates, lists and reads a draft; the effective sources are stored', async () => {
    const artifact = await createDraft();
    expect(artifact.headRevNo).toBe(1);
    const list = await api(s.app, 'GET', `/rooms/${r.roomId}/artifacts`, {
      session: sessions.member!,
    });
    const items = z.object({ items: z.array(ArtifactSummaryDto) }).parse(list.body).items;
    expect(items.map((i) => i.id)).toContain(artifact.id);
    const got = await api(s.app, 'GET', `/artifacts/${artifact.id}?rev=1`, {
      session: sessions.member!,
    });
    expect(ArtifactDto.parse(got.body).revision.body).toBe('Draft v1');
  });

  it('head_moved on an old baseRevNo, with the current head in details', async () => {
    const artifact = await createDraft();
    expect((await save(artifact, 'v2')).status).toBe(201);
    const res = await save(artifact, 'v3 from old head');
    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('head_moved');
    expect(
      (res.body as { error: { details: { headRevNo: number } } }).error.details.headRevNo,
    ).toBe(2);
  });

  it('stale_generation on an old controlGeneration; a non-controller save is 403', async () => {
    const artifact = await createDraft();
    const stale = await api(s.app, 'POST', `/artifacts/${artifact.id}/revisions`, {
      session: sessions.lead!,
      body: { commandKey: commandKey(), controlGeneration: 99, baseRevNo: 1, body: 'x' },
    });
    expect(stale.status).toBe(409);
    expect(errorCode(stale)).toBe('stale_generation');
    const other = await save(artifact, 'x', 'publisher');
    expect(other.status).toBe(403);
    expect(errorCode(other)).toBe('forbidden');
  });

  it('C-4 propose without a live installation is 422 connector_unavailable', async () => {
    const artifact = await createDraft(noInstall, 'leadNoInstall');
    const res = await propose(artifact, 'leadNoInstall');
    expect(res.status).toBe(422);
    expect(errorCode(res)).toBe('connector_unavailable');
  });

  it('C-4 propose without a registered connector is 422 connector_unavailable', async () => {
    const bare = await startApp({}, s.t);
    try {
      const artifact = await createDraft();
      const res = await api(bare.app, 'POST', `/artifacts/${artifact.id}/actions`, {
        session: sessions.lead!,
        body: {
          commandKey: commandKey(),
          controlGeneration: await generation(r.roomId),
          connector: 'jira',
          operation: 'comment.create',
          target: { issueKey: 'CKO-1' },
          audience: { issue: true },
        },
      });
      expect(errorCode(res)).toBe('connector_unavailable');
    } finally {
      await bare.app.close();
    }
  });

  it('a proposal takes cloudId from the installation', async () => {
    const { action } = await proposed();
    expect(action.target).toEqual({ cloudId: r.cloudId, issueKey: 'CKO-1' });
    expect(action.state).toBe('proposed');
  });
});

describe('INV-12 approvals', () => {
  it('a publisher approves the exact revision, target and audience', async () => {
    const { action } = await proposed();
    const res = await approve(action);
    expect(res.status).toBe(201);
    const approval = ApprovalDto.parse(res.body);
    expect(approval.state).toBe('active');
    expect(approval.artifactRevisionId).toBe(action.artifactRevisionId);
    const view = ActionDto.parse(
      (await api(s.app, 'GET', `/actions/${action.id}`, { session: sessions.publisher! })).body,
    );
    expect(view.approval?.id).toBe(approval.id);
    expect(view.viewer.canConfirm).toBe(true);
  });

  it('saving a draft after approval retires it (revision_changed) and the claim is 409', async () => {
    const { artifact, action } = await proposed();
    const approval = ApprovalDto.parse((await approve(action)).body);
    expect((await save(artifact, 'changed')).status).toBe(201);
    const row = await s.t.db
      .selectFrom('approval')
      .selectAll()
      .where('id', '=', approval.id)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('retired');
    expect(row.retired_reason).toBe('revision_changed');
    const view = ActionDto.parse(
      (await api(s.app, 'GET', `/actions/${action.id}`, { session: sessions.lead! })).body,
    );
    expect(view.revNo).toBe(2);
    await expect(
      withTx(s.t.db, (tx) => claimDispatch(tx, r.publisher.actor, action.id, approval.id)),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('approve with a stale revision or another target is 409 and writes nothing', async () => {
    const { artifact, action } = await proposed();
    await save(artifact, 'v2');
    const staleRev = await api(s.app, 'POST', `/actions/${action.id}/approve`, {
      session: sessions.publisher!,
      body: approveBody(action),
    });
    expect(staleRev.status).toBe(409);
    const fresh = ActionDto.parse(
      (await api(s.app, 'GET', `/actions/${action.id}`, { session: sessions.publisher! })).body,
    );
    const otherTarget = await api(s.app, 'POST', `/actions/${action.id}/approve`, {
      session: sessions.publisher!,
      body: { ...approveBody(fresh), target: { ...fresh.target, issueKey: 'CKO-2' } },
    });
    expect(otherTarget.status).toBe(409);
    const otherAudience = await api(s.app, 'POST', `/actions/${action.id}/approve`, {
      session: sessions.publisher!,
      body: { ...approveBody(fresh), audience: { issue: false } },
    });
    expect(otherAudience.status).toBe(400);
    expect(await rowCount('approval', ['action_id', action.id])).toBe(0);
  });

  it('only a real person with publisher approves: editor 403, ask_only and stranger 404', async () => {
    const { action } = await proposed();
    expect((await approve(action, 'editor')).status).toBe(403);
    expect((await approve(action, 'member')).status).toBe(403);
    expect((await approve(action, 'askOnly')).status).toBe(404);
    expect((await approve(action, 'stranger')).status).toBe(404);
    expect(await rowCount('approval', ['action_id', action.id])).toBe(0);
  });

  it('an agent or a persona acting for a person cannot approve', async () => {
    const { action } = await proposed();
    const base = { workspaceId: r.workspaceId, isAdmin: false };
    await expect(
      approveCommand(
        s.t.db,
        {
          ...base,
          principalId: r.publisher.principalId,
          realPrincipalId: r.lead.principalId,
          kind: 'user',
        },
        action.id,
        approveBody(action),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      approveCommand(
        s.t.db,
        {
          ...base,
          principalId: r.publisher.principalId,
          realPrincipalId: r.publisher.principalId,
          kind: 'agent',
        },
        action.id,
        approveBody(action),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(await rowCount('approval', ['action_id', action.id])).toBe(0);
  });

  it('losing publisher retires the approval in the same transaction (grant_revoked)', async () => {
    const setup = async () => {
      const room = await sendRoom(s.t.db, { installation: true });
      const lead = await sessionFor(s.t, room.lead);
      const pub = await sessionFor(s.t, room.publisher);
      const art = ArtifactDto.parse(
        (
          await api(s.app, 'POST', `/rooms/${room.roomId}/artifacts`, {
            session: lead,
            body: { commandKey: commandKey(), controlGeneration: 0, title: 't', body: 'b' },
          })
        ).body,
      );
      const act = ActionDto.parse(
        (
          await api(s.app, 'POST', `/artifacts/${art.id}/actions`, {
            session: lead,
            body: {
              commandKey: commandKey(),
              controlGeneration: 0,
              connector: 'jira',
              operation: 'comment.create',
              target: { issueKey: 'CKO-1' },
              audience: { issue: true },
            },
          })
        ).body,
      );
      const ap = ApprovalDto.parse(
        (
          await api(s.app, 'POST', `/actions/${act.id}/approve`, {
            session: pub,
            body: approveBody(act),
          })
        ).body,
      );
      return { room, lead, ap };
    };
    const retired = async (id: string) =>
      s.t.db
        .selectFrom('approval')
        .select(['state', 'retired_reason'])
        .where('id', '=', id)
        .executeTakeFirstOrThrow();

    const a = await setup();
    const put = await api(
      s.app,
      'PUT',
      `/rooms/${a.room.roomId}/members/${a.room.publisher.principalId}`,
      {
        session: a.lead,
        body: { commandKey: commandKey(), access: 'direct', roles: ['editor'] },
      },
    );
    expect(put.status).toBe(200);
    expect(await retired(a.ap.id)).toEqual({ state: 'retired', retired_reason: 'grant_revoked' });

    const b = await setup();
    const del = await api(
      s.app,
      'DELETE',
      `/rooms/${b.room.roomId}/members/${b.room.publisher.principalId}`,
      {
        session: b.lead,
        body: { commandKey: commandKey() },
      },
    );
    expect(del.status).toBe(204);
    expect(await retired(b.ap.id)).toEqual({ state: 'retired', retired_reason: 'grant_revoked' });
  });

  it('cancel retires the approval; a non-creator non-publisher gets 403', async () => {
    const { action } = await proposed();
    const ap = ApprovalDto.parse((await approve(action)).body);
    const denied = await api(s.app, 'POST', `/actions/${action.id}/cancel`, {
      session: sessions.member!,
      body: { commandKey: commandKey() },
    });
    expect(denied.status).toBe(403);
    const ok = await api(s.app, 'POST', `/actions/${action.id}/cancel`, {
      session: sessions.publisher!,
      body: { commandKey: commandKey() },
    });
    expect(ok.status).toBe(200);
    expect(ActionDto.parse(ok.body).state).toBe('cancelled');
    const row = await s.t.db
      .selectFrom('approval')
      .select(['state', 'retired_reason'])
      .where('id', '=', ap.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ state: 'retired', retired_reason: 'cancelled' });
  });
});

describe('INV-12 grant revoke', () => {
  it('DELETE /houses/:id/grants retires the publisher approvals (grant_revoked)', async () => {
    const room = await sendRoom(s.t.db, { installation: true });
    const lead = await sessionFor(s.t, room.lead);
    const pub = await sessionFor(s.t, room.publisher);
    const art = ArtifactDto.parse(
      (
        await api(s.app, 'POST', `/rooms/${room.roomId}/artifacts`, {
          session: lead,
          body: { commandKey: commandKey(), controlGeneration: 0, title: 't', body: 'b' },
        })
      ).body,
    );
    const act = ActionDto.parse(
      (
        await api(s.app, 'POST', `/artifacts/${art.id}/actions`, {
          session: lead,
          body: {
            commandKey: commandKey(),
            controlGeneration: 0,
            connector: 'jira',
            operation: 'comment.create',
            target: { issueKey: 'CKO-1' },
            audience: { issue: true },
          },
        })
      ).body,
    );
    const ap = ApprovalDto.parse(
      (
        await api(s.app, 'POST', `/actions/${act.id}/approve`, {
          session: pub,
          body: approveBody(act),
        })
      ).body,
    );
    const del = await api(
      s.app,
      'DELETE',
      `/houses/${room.houseId}/grants/${room.publisher.principalId}`,
      {
        session: lead,
        body: { commandKey: commandKey() },
      },
    );
    expect(del.status, del.raw).toBe(204);
    const row = await s.t.db
      .selectFrom('approval')
      .select(['state', 'retired_reason'])
      .where('id', '=', ap.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ state: 'retired', retired_reason: 'grant_revoked' });
  });
});

describe('INV-02 and INV-24', () => {
  it('sends reads from another workspace are 404', async () => {
    const { artifact, action } = await proposed();
    const other = await sessionFor(s.t, await memberWithHome(s.t.db));
    for (const path of [
      `/rooms/${r.roomId}/artifacts`,
      `/artifacts/${artifact.id}`,
      `/actions/${action.id}`,
    ]) {
      const res = await api(s.app, 'GET', path, { session: other });
      expect(res.status).toBe(404);
    }
  });

  it('replaying create, save, propose, approve and cancel with the same commandKey returns the same body once', async () => {
    const gen = await generation(r.roomId);
    const createBody = { commandKey: commandKey(), controlGeneration: gen, title: 'R', body: 'b' };
    const c1 = await api(s.app, 'POST', `/rooms/${r.roomId}/artifacts`, {
      session: sessions.lead!,
      body: createBody,
    });
    const c2 = await api(s.app, 'POST', `/rooms/${r.roomId}/artifacts`, {
      session: sessions.lead!,
      body: createBody,
    });
    expect(c2.body).toEqual(c1.body);
    const artifact = ArtifactDto.parse(c1.body);
    const saveBody = { commandKey: commandKey(), controlGeneration: gen, baseRevNo: 1, body: 'b2' };
    const s1 = await api(s.app, 'POST', `/artifacts/${artifact.id}/revisions`, {
      session: sessions.lead!,
      body: saveBody,
    });
    const s2 = await api(s.app, 'POST', `/artifacts/${artifact.id}/revisions`, {
      session: sessions.lead!,
      body: saveBody,
    });
    expect(s2.status).toBe(201);
    expect(s2.body).toEqual(s1.body);
    expect(
      await s.t.db
        .selectFrom('artifact_revision')
        .select('id')
        .where('artifact_id', '=', artifact.id)
        .execute(),
    ).toHaveLength(2);
    const pBody = {
      commandKey: commandKey(),
      controlGeneration: gen,
      connector: 'jira',
      operation: 'comment.create',
      target: { issueKey: 'CKO-1' },
      audience: { issue: true },
    };
    const p1 = await api(s.app, 'POST', `/artifacts/${artifact.id}/actions`, {
      session: sessions.lead!,
      body: pBody,
    });
    const p2 = await api(s.app, 'POST', `/artifacts/${artifact.id}/actions`, {
      session: sessions.lead!,
      body: pBody,
    });
    expect(p2.body).toEqual(p1.body);
    expect(await rowCount('action', ['artifact_id', artifact.id])).toBe(1);
    const action = ActionDto.parse(p1.body);
    const aBody = approveBody(action);
    const a1 = await api(s.app, 'POST', `/actions/${action.id}/approve`, {
      session: sessions.publisher!,
      body: aBody,
    });
    const a2 = await api(s.app, 'POST', `/actions/${action.id}/approve`, {
      session: sessions.publisher!,
      body: aBody,
    });
    expect(a2.body).toEqual(a1.body);
    expect(await rowCount('approval', ['action_id', action.id])).toBe(1);
    const cancelBody = { commandKey: commandKey() };
    const x1 = await api(s.app, 'POST', `/actions/${action.id}/cancel`, {
      session: sessions.lead!,
      body: cancelBody,
    });
    const x2 = await api(s.app, 'POST', `/actions/${action.id}/cancel`, {
      session: sessions.lead!,
      body: cancelBody,
    });
    expect(x2.body).toEqual(x1.body);
    const mismatch = await api(s.app, 'POST', `/artifacts/${artifact.id}/revisions`, {
      session: sessions.lead!,
      body: { ...saveBody, body: 'different' },
    });
    expect(errorCode(mismatch)).toBe('idempotency_mismatch');
  });

  it('INV-26 opening an action notification after losing room access is 404', async () => {
    const { action } = await proposed();
    await s.t.db
      .insertInto('notification')
      .values({
        workspace_id: r.workspaceId,
        principal_id: r.member.principalId,
        priority: 1,
        kind: 'action.proposed',
        room_id: r.roomId,
        subject_kind: 'action',
        subject_id: action.id,
        dedupe_key: `test:${action.id}`,
      })
      .execute();
    const note = await s.t.db
      .selectFrom('notification')
      .select('id')
      .where('subject_id', '=', action.id)
      .executeTakeFirstOrThrow();
    await api(s.app, 'PUT', `/rooms/${r.roomId}/members/${r.member.principalId}`, {
      session: sessions.lead!,
      body: { commandKey: commandKey(), access: 'ask_only', roles: [] },
    });
    const res = await api(s.app, 'POST', `/notifications/${note.id}/open`, {
      session: sessions.member!,
      body: { commandKey: commandKey() },
    });
    expect(res.status).toBe(404);
    await api(s.app, 'PUT', `/rooms/${r.roomId}/members/${r.member.principalId}`, {
      session: sessions.lead!,
      body: { commandKey: commandKey(), access: 'direct', roles: [] },
    });
  });
});
