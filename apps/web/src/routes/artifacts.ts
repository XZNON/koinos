import { CreateArtifactBody, ProposeSendBody, SaveDraftBody, Uuid } from '@koinos/contracts';
import {
  createArtifactCommand,
  getArtifact,
  listArtifacts,
  proposeSendCommand,
  saveDraftCommand,
} from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });
const RevQuery = z.object({ rev: z.coerce.number().int().positive().optional() });
const either = { auth: 'either' as const };

export const artifactRoutes: RouteRegistrar = (zodApp, { db, connectors }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/rooms/:id/artifacts',
    { config: either, schema: { params: IdParams } },
    async (req) => ({
      items: await listArtifacts(db, requireAuth(req).actor, req.params.id),
    }),
  );

  app.get(
    '/artifacts/:id',
    { config: either, schema: { params: IdParams, querystring: RevQuery } },
    async (req) => getArtifact(db, requireAuth(req).actor, req.params.id, req.query.rev),
  );

  app.post(
    '/rooms/:id/artifacts',
    { config: either, schema: { params: IdParams, body: CreateArtifactBody } },
    async (req, reply) => {
      const out = await createArtifactCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/artifacts/:id/revisions',
    { config: either, schema: { params: IdParams, body: SaveDraftBody } },
    async (req, reply) => {
      const out = await saveDraftCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/artifacts/:id/actions',
    { config: either, schema: { params: IdParams, body: ProposeSendBody } },
    async (req, reply) => {
      const out = await proposeSendCommand(
        db,
        requireAuth(req).actor,
        connectors,
        req.params.id,
        req.body,
      );
      return reply.code(out.status).send(out.body);
    },
  );
};
