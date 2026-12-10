import { ActAsBody, DemoFaultBody, DemoSetupBody } from '@koinos/contracts';
import {
  KoinosError,
  assertPersonaSwitch,
  assertPersonaTarget,
  assertSetupCaller,
  listPersonas,
  loadActor,
  readJiraIssue,
  runCommand,
  setupDemo,
  type Actor,
} from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { buildSessionDto } from '../auth/session-dto.js';
import { setActingPrincipal } from '../auth/sessions.js';
import { requireAuth, requireSession } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

/** Demo mode (V1-49, INV-29): both flags and the real person's admin right, else 404 on every route. */
export const demoRoutes: RouteRegistrar = (
  zodApp,
  { db, demoAllowed, faults, connectors, tokenCache },
) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();
  const access = (actor: Actor) => ({
    workspaceId: actor.workspaceId,
    realPrincipalId: actor.realPrincipalId,
    envAllowed: demoAllowed,
  });

  app.get('/demo/personas', { config: { auth: 'either' } }, async (req) => {
    const { actor } = requireAuth(req);
    await assertPersonaSwitch(db, access(actor));
    return listPersonas(db, actor.workspaceId);
  });

  app.post(
    '/demo/act-as',
    { config: { auth: 'cookie' }, schema: { body: ActAsBody } },
    async (req) => {
      const session = requireSession(req);
      const { actor } = session;
      const target = req.body.principalId;
      let next: Actor;
      if (target === null || target === actor.realPrincipalId) {
        await assertPersonaSwitch(db, access(actor));
        next = await loadActor(db, actor.realPrincipalId);
      } else {
        const persona = await assertPersonaTarget(db, {
          ...access(actor),
          targetPrincipalId: target,
        });
        next = {
          ...actor,
          principalId: persona.principalId,
          kind: persona.kind,
          isAdmin: persona.isAdmin,
        };
      }
      await setActingPrincipal(db, session.tokenHash, next.principalId);
      return buildSessionDto(db, session.userAccountId, next, demoAllowed);
    },
  );

  // Setup is the one demo route reachable before demo mode: its purpose is enabling it (S13b).
  app.post(
    '/demo/setup',
    { config: { auth: 'either' }, schema: { body: DemoSetupBody } },
    async (req, reply) => {
      const auth = requireAuth(req);
      const { actor } = auth;
      await assertSetupCaller(db, actor, demoAllowed);
      // The API needs a live Forge installation; the CLI is the path for standalone workspaces (ruling 5).
      const installation = await db
        .selectFrom('forge_installation')
        .select('installation_id')
        .where('workspace_id', '=', actor.workspaceId)
        .where('revoked_at', 'is', null)
        .executeTakeFirst();
      if (!installation || !connectors.get('jira')) {
        throw new KoinosError('connector_unavailable', 'Jira is not connected to this workspace');
      }
      // Under FIT the viewer's own token must read the issue; a cookie request checks the format only.
      const credential = auth.forge?.user;
      if (credential) {
        try {
          await readJiraIssue(db, actor, {
            registry: connectors,
            key: req.body.issueKey,
            credential,
            onAuthExpired: (c) => {
              if (c.kind === 'forge_user') tokenCache.evictUser(c.installationId, c.accountId);
            },
          });
        } catch (err) {
          if (err instanceof KoinosError && err.code === 'not_found') {
            throw new KoinosError('validation_failed', 'That Jira issue cannot be read', {
              issues: ['issueKey'],
            });
          }
          throw err;
        }
      }
      const out = await setupDemo(db, actor, {
        commandKey: req.body.commandKey,
        issueKey: req.body.issueKey,
        envAllowed: demoAllowed,
      });
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/demo/faults',
    { config: { auth: 'either' }, schema: { body: DemoFaultBody } },
    async (req, reply) => {
      const { actor } = requireAuth(req);
      let cloudId = '';
      const out = await runCommand(
        db,
        {
          principalId: actor.principalId,
          commandKey: req.body.commandKey,
          routeId: 'POST /demo/faults',
          body: req.body,
          authorize: async (tx) => {
            // A persona never arms a fault: it stands for the real person's own action.
            if (actor.principalId !== actor.realPrincipalId) {
              throw new KoinosError('not_found', 'Not found');
            }
            await assertPersonaSwitch(tx, access(actor));
            const installation = await tx
              .selectFrom('forge_installation')
              .select('cloud_id')
              .where('workspace_id', '=', actor.workspaceId)
              .where('revoked_at', 'is', null)
              .executeTakeFirst();
            if (!installation) {
              throw new KoinosError(
                'connector_unavailable',
                'Jira is not connected to this workspace',
              );
            }
            cloudId = installation.cloud_id;
          },
        },
        () => Promise.resolve({ status: 204, body: null }),
      );
      // Armed only by a new receipt: a replay never re-arms a consumed fault (S13 ruling 7).
      if (!out.replayed) {
        faults.arm(cloudId, { workspaceId: actor.workspaceId, principalId: actor.realPrincipalId });
      }
      return reply.code(204).send();
    },
  );
};
