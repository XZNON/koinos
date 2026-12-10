import { SignInBody, SwitchWorkspaceBody } from '@koinos/contracts';
import { KoinosError, hashPassword, loadActor, verifyPassword } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { buildSessionDto } from '../auth/session-dto.js';
import { createSession, deleteSession } from '../auth/sessions.js';
import { requireAuth, requireSession } from '../plugins/auth.js';
import { clearSessionCookie, setSessionCookie, type RouteRegistrar } from './types.js';

const BAD_CREDENTIALS = 'Email or password is incorrect';

// Verified against when the email is unknown, so both failures cost the same time and read the same.
let dummyHash: Promise<string> | undefined;
const getDummyHash = (): Promise<string> => (dummyHash ??= hashPassword('koinos-dummy-password'));

export const authRoutes: RouteRegistrar = (zodApp, deps) => {
  const { db } = deps;
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/auth/sign-in',
    { config: { auth: 'public', limit: 'auth' }, schema: { body: SignInBody } },
    async (req, reply) => {
      const body = req.body;
      const account = await db
        .selectFrom('user_account')
        .select(['id', 'password_hash'])
        .where((eb) => eb(eb.fn('lower', ['email']), '=', body.email.toLowerCase()))
        .where('disabled_at', 'is', null)
        .executeTakeFirst();
      const ok = await verifyPassword(
        account?.password_hash ?? (await getDummyHash()),
        body.password,
      );
      if (!account || !ok) throw new KoinosError('unauthenticated', BAD_CREDENTIALS);

      const principals = await db
        .selectFrom('principal')
        .select(['id', 'workspace_id'])
        .where('user_account_id', '=', account.id)
        .where('status', '=', 'active')
        .orderBy('created_at', 'desc')
        .execute();
      let chosen = body.workspaceId
        ? principals.find((p) => p.workspace_id === body.workspaceId)
        : undefined;
      if (!body.workspaceId) {
        // Default workspace: the most recently used, else the newest membership.
        const recent = await db
          .selectFrom('auth_session')
          .select('workspace_id')
          .where('user_account_id', '=', account.id)
          .orderBy('last_seen_at', 'desc')
          .limit(1)
          .executeTakeFirst();
        chosen = principals.find((p) => p.workspace_id === recent?.workspace_id) ?? principals[0];
      }
      if (!chosen) throw new KoinosError('unauthenticated', BAD_CREDENTIALS);

      const token = await createSession(db, {
        userAccountId: account.id,
        workspaceId: chosen.workspace_id,
        principalId: chosen.id,
      });
      setSessionCookie(reply, deps, token);
      return buildSessionDto(db, account.id, await loadActor(db, chosen.id), deps.demoAllowed);
    },
  );

  app.post('/auth/sign-out', { config: { auth: 'cookie' } }, async (req, reply) => {
    await deleteSession(db, requireSession(req).tokenHash);
    clearSessionCookie(reply, deps);
    return reply.code(204).send();
  });

  app.get('/auth/session', { config: { auth: 'either' } }, async (req) => {
    const auth = requireAuth(req);
    // Under FIT there is no standalone account: the session lists this installation's workspace only.
    return buildSessionDto(db, auth.session?.userAccountId ?? null, auth.actor, deps.demoAllowed);
  });

  app.post(
    '/auth/workspace',
    { config: { auth: 'cookie' }, schema: { body: SwitchWorkspaceBody } },
    async (req) => {
      const session = requireSession(req);
      const body = req.body;
      const principal = await db
        .selectFrom('principal')
        .select('id')
        .where('user_account_id', '=', session.userAccountId)
        .where('workspace_id', '=', body.workspaceId)
        .where('status', '=', 'active')
        .executeTakeFirst();
      if (!principal) throw new KoinosError('not_found', 'Not found');
      await db
        .updateTable('auth_session')
        .set({
          workspace_id: body.workspaceId,
          principal_id: principal.id,
          acting_principal_id: principal.id,
        })
        .where('token_hash', '=', session.tokenHash)
        .execute();
      return buildSessionDto(
        db,
        session.userAccountId,
        await loadActor(db, principal.id),
        deps.demoAllowed,
      );
    },
  );
};
