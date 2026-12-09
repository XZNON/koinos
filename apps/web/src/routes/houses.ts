import { CommandBody, CreateHouseBody, SetGrantBody, Uuid } from '@koinos/contracts';
import {
  createHouseCommand,
  getHouse,
  listHouses,
  revokeGrantCommand,
  setGrantCommand,
} from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const HouseParams = z.object({ id: Uuid });
const GrantParams = z.object({ id: Uuid, principalId: Uuid });

export const houseRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get('/houses', { config: { auth: 'either' } }, async (req) => ({
    items: await listHouses(db, requireAuth(req).actor),
  }));

  app.post(
    '/houses',
    { config: { auth: 'either' }, schema: { body: CreateHouseBody } },
    async (req, reply) => {
      const out = await createHouseCommand(db, requireAuth(req).actor, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.get(
    '/houses/:id',
    { config: { auth: 'either' }, schema: { params: HouseParams } },
    async (req) => getHouse(db, requireAuth(req).actor, req.params.id),
  );

  app.put(
    '/houses/:id/grants/:principalId',
    { config: { auth: 'either' }, schema: { params: GrantParams, body: SetGrantBody } },
    async (req, reply) => {
      const { id, principalId } = req.params;
      const out = await setGrantCommand(db, requireAuth(req).actor, id, principalId, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.delete(
    '/houses/:id/grants/:principalId',
    { config: { auth: 'either' }, schema: { params: GrantParams, body: CommandBody } },
    async (req, reply) => {
      const { id, principalId } = req.params;
      const out = await revokeGrantCommand(
        db,
        requireAuth(req).actor,
        id,
        principalId,
        req.body.commandKey,
      );
      return reply.code(out.status).send();
    },
  );
};
