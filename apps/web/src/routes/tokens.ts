import { CommandBody, CreatePatBody, Uuid } from '@koinos/contracts';
import { createPat, listPats, revokePat } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const TokenParams = z.object({ id: Uuid });

/**
 * Personal access tokens (06, D23). Browser and Forge routes only: a PAT never authenticates them.
 * The token is in the 201 body once and never logged or stored (the route has no body logging).
 */
export const tokenRoutes: RouteRegistrar = (zodApp, { db, publicOrigin }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get('/tokens', { config: { auth: 'either' } }, async (req) => ({
    items: await listPats(db, requireAuth(req).actor),
  }));

  app.post(
    '/tokens',
    { config: { auth: 'either' }, schema: { body: CreatePatBody } },
    async (req, reply) => {
      const out = await createPat(db, requireAuth(req).actor, req.body, {
        mcpUrl: `${publicOrigin}/mcp`,
      });
      void reply.header('cache-control', 'no-store');
      return reply.code(out.status).send(out.body);
    },
  );

  app.delete(
    '/tokens/:id',
    { config: { auth: 'either' }, schema: { params: TokenParams, body: CommandBody } },
    async (req, reply) => {
      const out = await revokePat(db, requireAuth(req).actor, req.params.id, req.body.commandKey);
      return reply.code(out.status).send();
    },
  );
};
