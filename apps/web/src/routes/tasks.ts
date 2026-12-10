import {
  AssignTaskBody,
  CreateTaskBody,
  TaskCommandBody,
  TaskStatus,
  UpdateTaskBody,
  Uuid,
} from '@koinos/contracts';
import {
  acceptTaskCommand,
  assignTaskCommand,
  cancelTaskCommand,
  createTaskCommand,
  declineTaskCommand,
  failTaskCommand,
  getTask,
  listTasks,
  updateTaskCommand,
} from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });
const StatusQuery = z.object({ status: TaskStatus.optional() });
const either = { auth: 'either' as const };

export const taskRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/rooms/:id/tasks',
    { config: either, schema: { params: IdParams, querystring: StatusQuery } },
    async (req) => ({
      items: await listTasks(db, requireAuth(req).actor, req.params.id, req.query.status),
    }),
  );

  app.get('/tasks/:id', { config: either, schema: { params: IdParams } }, async (req) =>
    getTask(db, requireAuth(req).actor, req.params.id),
  );

  app.post(
    '/rooms/:id/tasks',
    { config: either, schema: { params: IdParams, body: CreateTaskBody } },
    async (req, reply) => {
      const out = await createTaskCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.patch(
    '/tasks/:id',
    { config: either, schema: { params: IdParams, body: UpdateTaskBody } },
    async (req, reply) => {
      const out = await updateTaskCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/tasks/:id/assign',
    { config: either, schema: { params: IdParams, body: AssignTaskBody } },
    async (req, reply) => {
      const out = await assignTaskCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  const simple = [
    ['accept', acceptTaskCommand],
    ['decline', declineTaskCommand],
    ['cancel', cancelTaskCommand],
    ['fail', failTaskCommand],
  ] as const;
  for (const [name, command] of simple) {
    app.post(
      `/tasks/:id/${name}`,
      { config: either, schema: { params: IdParams, body: TaskCommandBody } },
      async (req, reply) => {
        const out = await command(db, requireAuth(req).actor, req.params.id, req.body);
        return reply.code(out.status).send(out.body);
      },
    );
  }
};
