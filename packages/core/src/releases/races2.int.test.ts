import type { Connector } from '@koinos/contracts';
import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { askRooms, waitUntilBlocked, type AskRooms } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectorRegistry } from '../connectors/registry.js';
import { proposeSendCommand } from '../sends/actions.js';
import { approveCommand } from '../sends/approvals.js';
import { createArtifactCommand, saveDraftCommand, saveDraftTx } from '../sends/artifacts.js';
import { claimDispatch } from '../sends/claim.js';
import { grantClearanceCommand, grantClearanceTx } from '../sends/holds/grant.js';
import { lockRoom } from '../sends/locks.js';
import { releaseCommand, requestReleaseCommand } from './index.js';

let t: TestDb;
const connectors = connectorRegistry([{ id: 'jira' } as unknown as Connector]);
let n = 0;
const key = (): string => `01900000-0000-7000-8000-${(++n + 5000).toString(16).padStart(12, '0')}`;

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

async function released(r: AskRooms) {
  const p = (
    await requestReleaseCommand(t.db, r.proposer.actor, r.backendId, {
      commandKey: key(),
      audienceRoomId: r.frontendId,
      body: 'Answer.',
      citedDecisionRevisionIds: [],
    })
  ).body;
  await releaseCommand(t.db, r.disclosureOwner.actor, p.id, { commandKey: key(), body: 'Answer.' });
  return p;
}

/** A draft in `roomId` by `actor` and its proposed send. */
async function draft(
  r: AskRooms,
  roomId: string,
  actor: AskRooms['lead']['actor'],
  cites: string[],
) {
  const artifact = (
    await createArtifactCommand(t.db, actor, roomId, {
      commandKey: key(),
      controlGeneration: 0,
      title: 'Note',
      body: 'text',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: cites,
    })
  ).body;
  const action = (
    await proposeSendCommand(t.db, actor, connectors, artifact.id, {
      commandKey: key(),
      controlGeneration: 0,
      connector: 'jira',
      operation: 'comment.create',
      target: { issueKey: 'CKO-1' },
      audience: { issue: true },
    })
  ).body;
  return { artifact, action };
}
const save = (rev: number, cites: string[]) => ({
  commandKey: key(),
  controlGeneration: 0,
  baseRevNo: rev,
  body: `text ${rev}`,
  basedOnDecisionRevisionIds: [],
  citesPublicationIds: cites,
});
const holdsOf = (actionId: string) =>
  t.db
    .selectFrom('hold')
    .selectAll()
    .where('action_id', '=', actionId)
    .where('kind', '=', 'clearance')
    .execute();
const lockBoth = async (tx: Parameters<typeof lockRoom>[0], r: AskRooms) => {
  for (const id of [r.backendId, r.frontendId].sort()) await lockRoom(tx, id);
};

describe('race 2: grant_clearance vs a draft save in another room citing the same publication', () => {
  it('either order: allow_external is true; the other room holds only if its save ran before the grant', async () => {
    for (const saveFirst of [true, false]) {
      const r = await askRooms(t.db);
      const p = await released(r);
      // Y: a Frontend send already held. X: a Backend (source room) send, saved with the cite below.
      const y = await draft(r, r.frontendId, r.lead.actor, [p.id]);
      const x = await draft(r, r.backendId, r.authority.actor, []);
      const yHold = (await holdsOf(y.action.id))[0];
      let other!: Promise<unknown>;
      await withTx(t.db, async (tx) => {
        await lockBoth(tx, r);
        if (saveFirst) {
          // A (save in X) holds the rooms; B (grant in Y) is proven blocked; A saves, then commits.
          other = grantClearanceCommand(t.db, r.crossOwner.actor, yHold?.id ?? '', {
            commandKey: key(),
          }).then(
            (v) => v,
            (e: unknown) => e,
          );
          await waitUntilBlocked(t.db);
          await saveDraftTx(tx, r.authority.actor, x.artifact.id, save(1, [p.id]));
        } else {
          other = saveDraftCommand(t.db, r.authority.actor, x.artifact.id, save(1, [p.id])).then(
            (v) => v,
            (e: unknown) => e,
          );
          await waitUntilBlocked(t.db);
          await grantClearanceTx(tx, r.crossOwner.actor, yHold?.id ?? '');
        }
      });
      expect(await other).toMatchObject(
        saveFirst
          ? { status: 200, body: { state: 'cleared' } }
          : { status: 201, body: { revision: { revNo: 2 } } },
      );
      expect((await holdsOf(y.action.id)).filter((h) => h.state === 'active')).toHaveLength(0);
      const xActive = (await holdsOf(x.action.id)).filter((h) => h.state === 'active');
      expect(xActive).toHaveLength(saveFirst ? 1 : 0);
      const row = await t.db
        .selectFrom('publication')
        .select('allow_external')
        .where('id', '=', p.id)
        .executeTakeFirstOrThrow();
      expect(row.allow_external).toBe(true);
      if (saveFirst) {
        // The next save places nothing new (allow_external), and a grant on X clears its hold.
        await saveDraftCommand(t.db, r.authority.actor, x.artifact.id, save(2, [p.id]));
        expect(await holdsOf(x.action.id)).toHaveLength(1);
      }
    }
  });
});

describe('race 3 (INV-13): clearance placement vs confirm', () => {
  it('either order: the action is dispatching with no hold, or proposed with exactly one active hold', async () => {
    for (const confirmFirst of [true, false]) {
      const r = await askRooms(t.db);
      const p = await released(r);
      const { artifact, action } = await draft(r, r.frontendId, r.lead.actor, []);
      const approval = (
        await approveCommand(t.db, r.publisher.actor, action.id, {
          commandKey: key(),
          artifactRevisionId: action.artifactRevisionId,
          target: action.target,
          audience: action.audience,
        })
      ).body;
      const confirm = (tx: Parameters<typeof lockRoom>[0]) =>
        claimDispatch(tx, r.publisher.actor, action.id, approval.id);
      let other!: Promise<unknown>;
      await withTx(t.db, async (tx) => {
        await lockRoom(tx, r.frontendId);
        if (confirmFirst) {
          other = saveDraftCommand(t.db, r.lead.actor, artifact.id, save(1, [p.id])).then(
            (v) => v,
            (e: unknown) => e,
          );
          await waitUntilBlocked(t.db);
          await confirm(tx);
        } else {
          other = withTx(t.db, (tx2) => confirm(tx2)).then(
            (v) => v,
            (e: unknown) => e,
          );
          await waitUntilBlocked(t.db);
          await saveDraftTx(tx, r.lead.actor, artifact.id, save(1, [p.id]));
        }
      });
      const outcome = await other;
      if (confirmFirst)
        expect(outcome).toMatchObject({ status: 201, body: { revision: { revNo: 2 } } });
      const state = (
        await t.db
          .selectFrom('action')
          .select('state')
          .where('id', '=', action.id)
          .executeTakeFirstOrThrow()
      ).state;
      const active = (await holdsOf(action.id)).filter((h) => h.state === 'active');
      if (confirmFirst) {
        expect(state).toBe('dispatching');
        expect(active).toHaveLength(0);
      } else {
        expect(outcome).toMatchObject({ code: 'conflict' });
        expect(state).toBe('proposed');
        expect(active).toHaveLength(1);
      }
    }
  });
});
