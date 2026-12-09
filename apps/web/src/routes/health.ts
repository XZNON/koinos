import { appliedCount, bundledCount } from '@koinos/db';
import type { FastifyInstance } from 'fastify';
import type { DbHandle } from '@koinos/db';
import { envelope } from '../errors.js';

export interface HealthDeps {
  pool: Pick<DbHandle['pool'], 'query'>;
  /** Migrations bundled in the image; injectable for tests. */
  bundled?: () => number;
}

/** `/healthz` does no I/O; `/readyz` needs the database and a fully migrated schema (12 §1). */
export function registerHealth(app: FastifyInstance, deps: HealthDeps): void {
  app.get('/healthz', { config: { auth: 'public' } }, () => ({ ok: true }));

  app.get('/readyz', { config: { auth: 'public' } }, async (_req, reply) => {
    try {
      await deps.pool.query('SELECT 1');
      const applied = await appliedCount(deps.pool);
      const bundled = (deps.bundled ?? bundledCount)();
      if (applied !== bundled) {
        return reply.code(503).send(envelope('internal', 'The database schema is behind'));
      }
      return { ok: true };
    } catch {
      return reply.code(503).send(envelope('internal', 'The database is not ready'));
    }
  });
}
