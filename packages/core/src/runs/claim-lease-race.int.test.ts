import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { acceptHandoffCommand } from '../handoffs/lease.js';
import { offerHandoffCommand } from '../handoffs/offer.js';
import { claimRun } from './claim.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

describe('INV-10 and INV-22: a lease accept racing a run claim (Q3)', () => {
  it('the claimed run is read-only, or its generation and requester match the committed control', async () => {
    for (let i = 0; i < 12; i++) {
      const f = await roomWithMaster(t.db, { extraMembers: 1 });
      const holder = f.extraMembers[0]!;
      const out = await postMessageCommand(t.db, f.person.actor, f.roomId, {
        commandKey: key(),
        body: 'queued',
        addressedIds: [f.masterAgentId],
      });
      const run = await t.db
        .selectFrom('run')
        .select('id')
        .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
        .executeTakeFirstOrThrow();
      const room0 = await t.db
        .selectFrom('room')
        .select('control_generation')
        .where('id', '=', f.roomId)
        .executeTakeFirstOrThrow();
      const offer = await offerHandoffCommand(t.db, f.person.actor, {
        commandKey: key(),
        kind: 'lease',
        roomId: f.roomId,
        toPrincipalId: holder.principalId,
        expectedGeneration: room0.control_generation,
      });
      await Promise.all([
        claimRun(t.db, run.id),
        acceptHandoffCommand(t.db, holder.actor, offer.body.id, {
          commandKey: key(),
          expectedGeneration: room0.control_generation,
        }),
      ]);
      const stored = await t.db
        .selectFrom('run')
        .select(['read_only', 'control_generation'])
        .where('id', '=', run.id)
        .executeTakeFirstOrThrow();
      const room = await t.db
        .selectFrom('room')
        .select(['control_generation', 'controller_principal_id'])
        .where('id', '=', f.roomId)
        .executeTakeFirstOrThrow();
      if (!stored.read_only) {
        // Claimed before the accept committed: it carries the generation it was compiled under,
        // which the accept then made stale (INV-22). It must never carry the new generation.
        expect(stored.control_generation).toBe(room0.control_generation);
        expect(room.control_generation).toBe(room0.control_generation + 1);
      }
      expect(room.controller_principal_id).toBe(holder.principalId);
    }
  });
});
