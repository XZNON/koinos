import { Readable } from 'node:stream';
import { authenticateRunToken, KoinosError, runModelRoute } from '@koinos/core';
import type { Db } from '@koinos/db';
import {
  forwardChatCompletion,
  GatewayError,
  resolveRunRoute,
  type ModelsConfig,
  type UpstreamResponse,
} from '@koinos/gateway';
import type { FastifyInstance } from 'fastify';
import { envelope } from '../errors.js';

/**
 * `POST /gateway/v1/chat/completions` (08 §5): OpenAI-compatible, streaming pass-through,
 * authenticated by run token. Reachable only on the internal network (Caddy answers 404 for
 * `/gateway/*`). The run's pinned route decides the provider; a different `model` is `forbidden`
 * before any provider request (INV-28).
 */
export function gatewayRoutes(
  app: FastifyInstance,
  deps: { db: Db; models: ModelsConfig; fetchImpl?: typeof fetch },
): void {
  app.post('/gateway/v1/chat/completions', async (req, reply) => {
    const header = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    const auth = header?.[1] ? await authenticateRunToken(deps.db, header[1]) : null;
    if (!auth) {
      return reply
        .code(401)
        .header('www-authenticate', 'Bearer')
        .send(envelope('unauthenticated', 'Invalid or expired token'));
    }
    const body = req.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new KoinosError('validation_failed', 'The request is not valid');
    }
    const payload = body as Record<string, unknown>;
    let upstream: UpstreamResponse;
    const abort = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) abort.abort();
    });
    try {
      const resolved = resolveRunRoute(
        deps.models,
        payload.model,
        await runModelRoute(deps.db, auth),
      );
      upstream = await forwardChatCompletion({
        resolved,
        body: payload,
        signal: abort.signal,
        runId: auth.runId,
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
        log: (entry) => {
          req.log.info(entry, 'gateway call');
        },
      });
    } catch (err) {
      if (err instanceof GatewayError) throw new KoinosError(err.code, err.message);
      throw err;
    }
    reply.hijack();
    reply.raw.writeHead(upstream.status, {
      'content-type': upstream.contentType,
      'cache-control': 'no-cache',
    });
    const stream = Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream);
    stream.on('error', () => reply.raw.destroy());
    stream.pipe(reply.raw);
  });
}
