import { createTestDb, type TestDb } from '@koinos/db/testing';
import { forgeInstallationPair, memberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../auth/password.js';
import type { Actor } from '../authz/actor.js';
import { isKoinosError } from '../errors.js';
import { hashLinkToken } from '../places/link-tokens.js';
import { acceptAccountLink, createAccountLink, ACCOUNT_LINK_TTL_MS } from './account-links.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const PASSWORD = 'correct-horse-battery';
const key = (): string => `01900000-0000-7000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`;

async function forgePerson(): Promise<{ actor: Actor; workspaceId: string; homeRoomId: string }> {
  const { a } = await forgeInstallationPair(t.db);
  return {
    workspaceId: a.workspaceId,
    homeRoomId: a.homeRoomId,
    actor: {
      principalId: a.principalId,
      realPrincipalId: a.principalId,
      workspaceId: a.workspaceId,
      kind: 'user',
      isAdmin: true,
    },
  };
}

const create = (actor: Actor, now?: Date) =>
  createAccountLink(t.db, actor, {
    commandKey: key(),
    publicOrigin: 'https://koinos.example',
    ...(now ? { now } : {}),
  });

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return isKoinosError(err) ? err.code : 'other';
  }
}

describe('createAccountLink', () => {
  it('stores only the hash, targets the actor and expires 10 minutes out (DN-3)', async () => {
    const { actor } = await forgePerson();
    const before = Date.now();
    const out = await create(actor);
    expect(out.status).toBe(201);
    const body = out.body as { code: string; url: string; expiresAt: string };
    expect(body.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(body.url).toBe(`https://koinos.example/link#${body.code}`);
    const row = await t.db
      .selectFrom('invitation')
      .selectAll()
      .where('token_hash', '=', hashLinkToken(body.code))
      .executeTakeFirstOrThrow();
    expect(row.kind).toBe('account_link');
    expect(row.target_principal_id).toBe(actor.principalId);
    expect(row.created_by).toBe(actor.principalId);
    expect(Math.abs(row.expires_at.getTime() - (before + ACCOUNT_LINK_TTL_MS))).toBeLessThan(5000);
    const raw = JSON.stringify(row);
    expect(raw).not.toContain(body.code);
  });

  it('INV-24 a replay returns the stored metadata without the code', async () => {
    const { actor } = await forgePerson();
    const commandKey = key();
    const input = { commandKey, publicOrigin: 'https://koinos.example' };
    const first = await createAccountLink(t.db, actor, input);
    const again = await createAccountLink(t.db, actor, input);
    expect(again.replayed).toBe(true);
    expect(again.body).toEqual({ expiresAt: (first.body as { expiresAt: string }).expiresAt });
    const stored = await t.db
      .selectFrom('command_receipt')
      .select('result')
      .where('principal_id', '=', actor.principalId)
      .where('command_key', '=', commandKey)
      .executeTakeFirstOrThrow();
    expect(JSON.stringify(stored.result)).not.toContain((first.body as { code: string }).code);
  });

  it('a target that already has an account gives already_linked', async () => {
    const m = await memberWithHome(t.db);
    expect(await codeOf(create(m.actor))).toBe('forbidden'); // not a Forge person
    const { actor } = await forgePerson();
    const account = await t.db
      .insertInto('user_account')
      .values({ email: `x-${key()}@example.test`, password_hash: 'x' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await t.db
      .updateTable('principal')
      .set({ user_account_id: account.id })
      .where('id', '=', actor.principalId)
      .execute();
    expect(await codeOf(create(actor))).toBe('already_linked');
  });
});

describe('acceptAccountLink', () => {
  const codeFor = async (actor: Actor, now?: Date): Promise<string> =>
    ((await create(actor, now)).body as { code: string }).code;

  it('with a new account sets principal.user_account_id and marks the invitation accepted', async () => {
    const p = await forgePerson();
    const code = await codeFor(p.actor);
    const email = `new-${key()}@example.test`;
    const out = await acceptAccountLink(t.db, { token: code, email, password: PASSWORD });
    expect(out.actor.principalId).toBe(p.actor.principalId);
    expect(out.actor.workspaceId).toBe(p.workspaceId);
    expect(out.homeRoomId).toBe(p.homeRoomId);
    const principal = await t.db
      .selectFrom('principal')
      .select('user_account_id')
      .where('id', '=', p.actor.principalId)
      .executeTakeFirstOrThrow();
    expect(principal.user_account_id).toBe(out.userAccountId);
    const inv = await t.db
      .selectFrom('invitation')
      .select(['state', 'accepted_by'])
      .where('token_hash', '=', hashLinkToken(code))
      .executeTakeFirstOrThrow();
    expect(inv).toEqual({ state: 'accepted', accepted_by: p.actor.principalId });
  });

  it('with an existing account and the right password links it; a wrong password is unauthenticated and keeps the code', async () => {
    const p = await forgePerson();
    const code = await codeFor(p.actor);
    const email = `old-${key()}@example.test`;
    const m = await memberWithHome(t.db, { email, passwordHash: await hashPassword(PASSWORD) });
    expect(
      await codeOf(acceptAccountLink(t.db, { token: code, email, password: 'wrong-password-1' })),
    ).toBe('unauthenticated');
    const out = await acceptAccountLink(t.db, { token: code, email, password: PASSWORD });
    expect(out.userAccountId).toBe(m.userAccountId);
  });

  it('INV-01 the code binds the target principal only: body principalId and workspaceId are ignored', async () => {
    const p = await forgePerson();
    const other = await forgePerson();
    const code = await codeFor(p.actor);
    const out = await acceptAccountLink(t.db, {
      token: code,
      email: `inv-${key()}@example.test`,
      password: PASSWORD,
      principalId: other.actor.principalId,
      workspaceId: other.workspaceId,
    } as never);
    expect(out.actor.principalId).toBe(p.actor.principalId);
    const untouched = await t.db
      .selectFrom('principal')
      .select('user_account_id')
      .where('id', '=', other.actor.principalId)
      .executeTakeFirstOrThrow();
    expect(untouched.user_account_id).toBeNull();
  });

  it('an account that already has a principal in that workspace gives already_linked', async () => {
    const p = await forgePerson();
    const code = await codeFor(p.actor);
    const email = `dup-${key()}@example.test`;
    await memberWithHome(t.db, {
      workspaceId: p.workspaceId,
      email,
      passwordHash: await hashPassword(PASSWORD),
    });
    expect(await codeOf(acceptAccountLink(t.db, { token: code, email, password: PASSWORD }))).toBe(
      'already_linked',
    );
  });

  it('DN-3 a code past 10 minutes, a reused code and an unknown code are not_found', async () => {
    const p = await forgePerson();
    const late = await codeFor(p.actor, new Date(Date.now() - ACCOUNT_LINK_TTL_MS - 1000));
    const email = `late-${key()}@example.test`;
    expect(await codeOf(acceptAccountLink(t.db, { token: late, email, password: PASSWORD }))).toBe(
      'not_found',
    );
    const justInside = await codeFor(p.actor, new Date(Date.now() - ACCOUNT_LINK_TTL_MS + 30_000));
    await acceptAccountLink(t.db, { token: justInside, email, password: PASSWORD });
    expect(
      await codeOf(acceptAccountLink(t.db, { token: justInside, email, password: PASSWORD })),
    ).toBe('not_found');
    expect(
      await codeOf(acceptAccountLink(t.db, { token: 'ZZZZZZZZ', email, password: PASSWORD })),
    ).toBe('not_found');
  });

  it('two accounts redeeming one code concurrently give one winner', async () => {
    const p = await forgePerson();
    const code = await codeFor(p.actor);
    const results = await Promise.all(
      [1, 2].map((i) =>
        codeOf(
          acceptAccountLink(t.db, {
            token: code,
            email: `race${i}-${key()}@example.test`,
            password: PASSWORD,
          }),
        ),
      ),
    );
    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r === 'not_found')).toHaveLength(1);
  });

  it('accepts a code typed in lower case with Crockford aliases (ruling 13)', async () => {
    const p = await forgePerson();
    const code = await codeFor(p.actor);
    const typed = code.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l');
    const out = await acceptAccountLink(t.db, {
      token: typed,
      email: `typed-${key()}@example.test`,
      password: PASSWORD,
    });
    expect(out.actor.principalId).toBe(p.actor.principalId);
  });
});
