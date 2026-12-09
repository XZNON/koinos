import { ReplyRequestActionBody, Uuid } from '@koinos/contracts';
import { cancelReplyRequestCommand, retryReplyRequestCommand } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const Params = z.object({ id: Uuid });

export const replyRequestRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();
  const options = {
    config: { auth: 'either' as const },
    schema: { params: Params, body: ReplyRequestActionBody },
  };

  app.post('/reply-requests/:id/cancel', options, async (req, reply) => {
    const outcome = await cancelReplyRequestCommand(
      db,
      requireAuth(req).actor,
      req.params.id,
      req.body.commandKey,
    );
    return reply.code(outcome.status).send(outcome.body);
  });

  app.post('/reply-requests/:id/retry', options, async (req, reply) => {
    const outcome = await retryReplyRequestCommand(
      db,
      requireAuth(req).actor,
      req.params.id,
      req.body.commandKey,
    );
    return reply.code(outcome.status).send(outcome.body);
  });
};
