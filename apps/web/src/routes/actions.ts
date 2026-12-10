import {
  ApproveBody,
  CancelActionBody,
  CheckAgainBody,
  ConfirmBody,
  SendAgainBody,
  Uuid,
} from '@koinos/contracts';
import {
  approveCommand,
  cancelActionCommand,
  checkAgainCommand,
  confirmSendCommand,
  getAction,
  sendAgainCommand,
} from '@koinos/core';
import type { ConnectorAuth } from '@koinos/contracts';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });
const either = { auth: 'either' as const };

export const actionRoutes: RouteRegistrar = (zodApp, { db, connectors, tokenCache }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();
  const onAuthExpired = (c: ConnectorAuth): void => {
    if (c.kind === 'forge_user') tokenCache.evictUser(c.installationId, c.accountId);
  };

  app.get('/actions/:id', { config: either, schema: { params: IdParams } }, async (req) =>
    getAction(db, requireAuth(req).actor, req.params.id),
  );

  app.post(
    '/actions/:id/approve',
    { config: either, schema: { params: IdParams, body: ApproveBody } },
    async (req, reply) => {
      const out = await approveCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/actions/:id/cancel',
    { config: either, schema: { params: IdParams, body: CancelActionBody } },
    async (req, reply) => {
      const out = await cancelActionCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  // The Jira user token of this request is the publisher's authority for the send (DN-4, DN-11).
  app.post(
    '/actions/:id/confirm',
    { config: either, schema: { params: IdParams, body: ConfirmBody } },
    async (req, reply) => {
      const auth = requireAuth(req);
      const out = await confirmSendCommand(db, auth.actor, req.params.id, req.body, {
        registry: connectors,
        credential: auth.forge?.user,
        onAuthExpired,
      });
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/actions/:id/check-again',
    { config: either, schema: { params: IdParams, body: CheckAgainBody } },
    async (req, reply) => {
      const auth = requireAuth(req);
      const out = await checkAgainCommand(db, auth.actor, req.params.id, req.body, {
        registry: connectors,
        credential: auth.forge?.user,
        onAuthExpired,
      });
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/actions/:id/send-again',
    { config: either, schema: { params: IdParams, body: SendAgainBody } },
    async (req, reply) => {
      const out = await sendAgainCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );
};
