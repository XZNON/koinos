import {
  PublicationCommandBody,
  PublicationListQuery,
  ReleaseBody,
  RequestReleaseBody,
  Uuid,
} from '@koinos/contracts';
import {
  listPublications,
  rejectCommand,
  releaseCommand,
  requestReleaseCommand,
  withdrawCommand,
} from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });
const either = { auth: 'either' as const };

/** Release routes (06 Decisions, judgments and releases). Role-gated: no `controlGeneration`. */
export const publicationRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/rooms/:id/publications',
    { config: either, schema: { params: IdParams, querystring: PublicationListQuery } },
    async (req) => ({
      items: await listPublications(
        db,
        requireAuth(req).actor,
        req.params.id,
        req.query.direction,
      ),
    }),
  );

  app.post(
    '/rooms/:id/publications',
    { config: either, schema: { params: IdParams, body: RequestReleaseBody } },
    async (req, reply) => {
      const out = await requestReleaseCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/publications/:id/release',
    { config: either, schema: { params: IdParams, body: ReleaseBody } },
    async (req, reply) => {
      const out = await releaseCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/publications/:id/reject',
    { config: either, schema: { params: IdParams, body: PublicationCommandBody } },
    async (req, reply) => {
      const out = await rejectCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/publications/:id/withdraw',
    { config: either, schema: { params: IdParams, body: PublicationCommandBody } },
    async (req, reply) => {
      const out = await withdrawCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );
};
