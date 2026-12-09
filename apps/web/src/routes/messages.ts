import { MessagesQuery, PostMessageBody } from '@koinos/contracts';
import { listMessages, postMessageCommand } from '@koinos/core';
import { requireAuth } from '../plugins/auth.js';
import { RoomParams } from './rooms.js';
import type { RouteRegistrar } from './types.js';

export const messageRoutes: RouteRegistrar = (app, { db }) => {
  app.get('/rooms/:id/messages', { config: { auth: 'either' } }, async (req) => {
    const { id } = RoomParams.parse(req.params);
    const query = MessagesQuery.parse(req.query);
    return { items: await listMessages(db, requireAuth(req).actor, id, query) };
  });

  // The author is the verified actor; no author, principal or workspace field of the body is read (INV-01).
  app.post('/rooms/:id/messages', { config: { auth: 'either' } }, async (req, reply) => {
    const { id } = RoomParams.parse(req.params);
    const body = PostMessageBody.parse(req.body);
    const outcome = await postMessageCommand(db, requireAuth(req).actor, id, body);
    return reply.code(outcome.status).send(outcome.body);
  });
};
