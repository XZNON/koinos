import { JiraIssueKey } from '@koinos/contracts';
import { readJiraIssue } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

export const jiraRoutes: RouteRegistrar = (zodApp, { db, connectors, tokenCache }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  // Under FIT the viewer's own user token reads the issue; a cookie request never reads Jira.
  app.get(
    '/jira/issues/:key',
    { config: { auth: 'either' }, schema: { params: z.object({ key: JiraIssueKey }) } },
    async (req, reply) => {
      const auth = requireAuth(req);
      const credential = auth.forge?.user;
      const issue = await readJiraIssue(db, auth.actor, {
        registry: connectors,
        key: req.params.key,
        credential,
        onAuthExpired: (c) => {
          if (c.kind === 'forge_user') tokenCache.evictUser(c.installationId, c.accountId);
        },
      });
      // The viewer's Jira data must never sit in a shared cache.
      void reply.header('cache-control', 'no-store');
      return issue;
    },
  );
};
