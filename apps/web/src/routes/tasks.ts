import {
  AssignTaskBody,
  CreateTaskBody,
  DependencyBody,
  JiraLinkBody,
  ReportBody,
  RestartTaskBody,
  ReviewBody,
  StopTaskBody,
  TaskCommandBody,
  TaskGuardedBody,
  TaskStatus,
  UpdateTaskBody,
  Uuid,
} from '@koinos/contracts';
import {
  acceptResultCommand,
  acceptTaskCommand,
  addDependencyCommand,
  assignTaskCommand,
  linkJiraCommand,
  removeDependencyCommand,
  reportTaskCommand,
  requestRevisionCommand,
  restartTaskCommand,
  stopTaskCommand,
  unlinkJiraCommand,
  cancelTaskCommand,
  createTaskCommand,
  declineTaskCommand,
  failTaskCommand,
  getTask,
  listTasks,
  taskBoardMeta,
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
    async (req) => {
      const { actor } = requireAuth(req);
      return {
        items: await listTasks(db, actor, req.params.id, req.query.status),
        ...(await taskBoardMeta(db, actor, req.params.id)),
      };
    },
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

  app.post(
    '/tasks/:id/stop',
    { config: either, schema: { params: IdParams, body: StopTaskBody } },
    async (req, reply) => {
      const out = await stopTaskCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/tasks/:id/restart',
    { config: either, schema: { params: IdParams, body: RestartTaskBody } },
    async (req, reply) => {
      const out = await restartTaskCommand(db, requireAuth(req).actor, req.params.id, req.body);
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

  app.post(
    '/tasks/:id/report',
    { config: either, schema: { params: IdParams, body: ReportBody } },
    async (req, reply) => {
      const out = await reportTaskCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  const reviews = [
    ['accept-result', acceptResultCommand],
    ['request-revision', requestRevisionCommand],
  ] as const;
  for (const [name, command] of reviews) {
    app.post(
      `/tasks/:id/${name}`,
      { config: either, schema: { params: IdParams, body: ReviewBody } },
      async (req, reply) => {
        const out = await command(db, requireAuth(req).actor, req.params.id, req.body);
        return reply.code(out.status).send(out.body);
      },
    );
  }

  app.post(
    '/tasks/:id/dependencies',
    { config: either, schema: { params: IdParams, body: DependencyBody } },
    async (req, reply) => {
      const out = await addDependencyCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.delete(
    '/tasks/:id/dependencies/:depId',
    {
      config: either,
      schema: { params: z.object({ id: Uuid, depId: Uuid }), body: TaskGuardedBody },
    },
    async (req, reply) => {
      const out = await removeDependencyCommand(
        db,
        requireAuth(req).actor,
        req.params.id,
        req.params.depId,
        req.body,
      );
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/tasks/:id/jira-link',
    { config: either, schema: { params: IdParams, body: JiraLinkBody } },
    async (req, reply) => {
      const out = await linkJiraCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.delete(
    '/tasks/:id/jira-link',
    { config: either, schema: { params: IdParams, body: TaskGuardedBody } },
    async (req, reply) => {
      const out = await unlinkJiraCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );
};
