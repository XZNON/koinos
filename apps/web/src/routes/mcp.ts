import { authenticateBearer, handleMcpRequest, RunRateLimiter } from '@koinos/mcp';
import type { ConnectorRegistry } from '@koinos/core';
import type { Db } from '@koinos/db';
import type { FastifyInstance } from 'fastify';
import { envelope } from '../errors.js';

/**
 * `POST /mcp` (07): Streamable HTTP, stateless, JSON responses. The bearer is a run token; a
 * missing, unknown, revoked or ended token is 401 before any JSON-RPC handling (INV-01, INV-30).
 * Registered outside `/api/v1`: no cookie, CSRF or per-principal limiter applies.
 */
export function mcpRoutes(
  app: FastifyInstance,
  deps: { db: Db; connectors?: ConnectorRegistry },
): void {
  const limiter = new RunRateLimiter();
  app.post('/mcp', async (req, reply) => {
    const auth = await authenticateBearer(deps.db, req.headers.authorization);
    if (!auth) {
      return reply
        .code(401)
        .header('www-authenticate', 'Bearer')
        .send(envelope('unauthenticated', 'Invalid or expired token'));
    }
    reply.hijack();
    try {
      await handleMcpRequest(
        {
          db: deps.db,
          limiter,
          ...(deps.connectors ? { connectors: deps.connectors } : {}),
          log: (entry) => {
            req.log.info(entry, 'mcp call');
          },
        },
        auth,
        req.raw,
        reply.raw,
        req.body,
      );
    } catch {
      req.log.error({ reqId: req.id }, 'mcp request failed');
      if (!reply.raw.headersSent) reply.raw.writeHead(500, { 'content-type': 'application/json' });
      reply.raw.end(JSON.stringify(envelope('internal', 'Something went wrong')));
    }
  });
  const notAllowed = (
    _req: unknown,
    reply: {
      code: (n: number) => { header: (k: string, v: string) => { send: (b: unknown) => unknown } };
    },
  ) => reply.code(405).header('allow', 'POST').send(envelope('validation_failed', 'Use POST'));
  app.get('/mcp', notAllowed);
  app.delete('/mcp', notAllowed);
}
