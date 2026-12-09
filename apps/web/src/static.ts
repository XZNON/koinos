import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { envelope } from './errors.js';

/** `apps/ui/dist/standalone`, relative to this file in `src/` or `dist/`. */
export const DEFAULT_STATIC_DIR = fileURLToPath(
  new URL('../../ui/dist/standalone', import.meta.url),
);

export const staticDirIfBuilt = (dir: string = DEFAULT_STATIC_DIR): string | undefined =>
  existsSync(path.join(dir, 'index.html')) ? dir : undefined;

/** Serves the built SPA with an `index.html` fallback for client-side routes. */
export async function registerStatic(app: FastifyInstance, dir: string): Promise<void> {
  await app.register(fastifyStatic, { root: dir, wildcard: false });
  app.get('/*', { config: { auth: 'public' } }, (req, reply) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/gateway/')) {
      return reply.code(404).send(envelope('not_found', 'Not found'));
    }
    return reply.sendFile('index.html');
  });
}
