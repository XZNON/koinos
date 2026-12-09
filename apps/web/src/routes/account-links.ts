import { CreateAccountLinkBody } from '@koinos/contracts';
import { createAccountLink } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { HttpError } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

export const accountLinkRoutes: RouteRegistrar = (zodApp, { db, publicOrigin }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  // FIT only: a cookie request is `unauthenticated` (06). Redeeming is `/invitations/accept`.
  app.post(
    '/account-links',
    { config: { auth: 'fit' }, schema: { body: CreateAccountLinkBody } },
    async (req, reply) => {
      const auth = requireAuth(req);
      if (auth.via !== 'fit') throw new HttpError('unauthenticated', 'Sign in to continue');
      const out = await createAccountLink(db, auth.actor, {
        commandKey: req.body.commandKey,
        publicOrigin,
      });
      void reply.header('cache-control', 'no-store');
      return reply.code(out.status).send(out.body);
    },
  );
};
