import { MarkReadyBody, PlaceHoldBody, ReasonBody, Uuid } from '@koinos/contracts';
import {
  backupClearCommand,
  markReadyCommand,
  overrideStaleCommand,
  placeHoldCommand,
} from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });
const either = { auth: 'either' as const };

/** Hold routes (06 Artifacts). Role-gated: no `controlGeneration`, no real principal needed. */
export const holdRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/actions/:id/holds',
    { config: either, schema: { params: IdParams, body: PlaceHoldBody } },
    async (req, reply) => {
      const out = await placeHoldCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/holds/:id/mark-ready',
    { config: either, schema: { params: IdParams, body: MarkReadyBody } },
    async (req, reply) => {
      const out = await markReadyCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/holds/:id/backup-clear',
    { config: either, schema: { params: IdParams, body: ReasonBody } },
    async (req, reply) => {
      const out = await backupClearCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/holds/:id/override-stale',
    { config: either, schema: { params: IdParams, body: ReasonBody } },
    async (req, reply) => {
      const out = await overrideStaleCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );
};
