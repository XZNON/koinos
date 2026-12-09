import { MessagesQuery, PostMessageBody } from '@koinos/contracts';
import { listMessages, postMessageCommand } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireAuth } from '../plugins/auth.js';
import { RoomParams } from './rooms.js';
import type { RouteRegistrar } from './types.js';

export const messageRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/rooms/:id/messages',
    { config: { auth: 'either' }, schema: { params: RoomParams, querystring: MessagesQuery } },
    async (req) => ({
      items: await listMessages(db, requireAuth(req).actor, req.params.id, req.query),
    }),
  );

  // The author is the verified actor; no author, principal or workspace field of the body is read (INV-01).
  app.post(
    '/rooms/:id/messages',
    { config: { auth: 'either' }, schema: { params: RoomParams, body: PostMessageBody } },
    async (req, reply) => {
      const outcome = await postMessageCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(outcome.status).send(outcome.body);
    },
  );
};
