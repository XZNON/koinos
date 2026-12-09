import type { Db } from '@koinos/db';
import { randomBytes } from 'node:crypto';

export interface MemberWithHome {
  workspaceId: string;
  userAccountId: string;
  principalId: string;
  homeRoomId: string;
  email: string;
  /** Shape of `Actor` in `@koinos/core` (testkit does not import core). */
  actor: {
    principalId: string;
    realPrincipalId: string;
    workspaceId: string;
    kind: 'user';
    isAdmin: boolean;
  };
}

export interface MemberWithHomeOptions {
  /** Reuse a workspace; by default a new standalone workspace is created. */
  workspaceId?: string;
  email?: string;
  displayName?: string;
  isAdmin?: boolean;
  /** An argon2 hash when the test signs in; the default is a placeholder that matches no password. */
  passwordHash?: string;
}

/** A workspace (unless given), an account, its principal and Home room with the owner row, by SQL. */
export async function memberWithHome(
  db: Db,
  options: MemberWithHomeOptions = {},
): Promise<MemberWithHome> {
  const suffix = randomBytes(4).toString('hex');
  const email = options.email ?? `person-${suffix}@example.test`;
  const workspaceId =
    options.workspaceId ??
    (
      await db
        .insertInto('workspace')
        .values({ name: `ws-${suffix}`, origin: 'standalone' })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
  const account = await db
    .insertInto('user_account')
    .values({ email, password_hash: options.passwordHash ?? 'not-a-real-hash' })
    .returning('id')
    .executeTakeFirstOrThrow();
  const principal = await db
    .insertInto('principal')
    .values({
      workspace_id: workspaceId,
      kind: 'user',
      display_name: options.displayName ?? `Person ${suffix}`,
      is_admin: options.isAdmin ?? false,
      user_account_id: account.id,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const room = await db
    .insertInto('room')
    .values({
      workspace_id: workspaceId,
      kind: 'home',
      name: 'Home',
      owner_principal_id: principal.id,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('room_member')
    .values({
      workspace_id: workspaceId,
      room_id: room.id,
      principal_id: principal.id,
      access: 'direct',
      added_by: principal.id,
    })
    .execute();
  return {
    workspaceId,
    userAccountId: account.id,
    principalId: principal.id,
    homeRoomId: room.id,
    email,
    actor: {
      principalId: principal.id,
      realPrincipalId: principal.id,
      workspaceId,
      kind: 'user',
      isAdmin: options.isAdmin ?? false,
    },
  };
}
