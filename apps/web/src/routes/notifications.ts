import { CommandBody, NotificationsQuery, Uuid } from '@koinos/contracts';
import { listNotifications, openNotificationCommand } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const NotificationParams = z.object({ id: Uuid });

export const notificationRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/notifications',
    { config: { auth: 'either' }, schema: { querystring: NotificationsQuery } },
    async (req) => listNotifications(db, requireAuth(req).actor, req.query),
  );

  app.post(
    '/notifications/:id/open',
    { config: { auth: 'either' }, schema: { params: NotificationParams, body: CommandBody } },
    async (req, reply) => {
      const out = await openNotificationCommand(
        db,
        requireAuth(req).actor,
        req.params.id,
        req.body.commandKey,
      );
      return reply.code(out.status).send(out.body);
    },
  );
};
