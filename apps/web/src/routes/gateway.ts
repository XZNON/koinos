import { Readable } from 'node:stream';
import { SystemOneRequest } from '@koinos/contracts';
import { authenticateRunToken, gatewayRunOutcomes, KoinosError, runModelRoute } from '@koinos/core';
import type { Db } from '@koinos/db';
import {
  Breakers,
  GatewayError,
  type GatewayPauseOptions,
  runChatCall,
  runSystemOneCall,
  verifyServiceToken,
  type Ceilings,
  type ModelsConfig,
  type UpstreamResponse,
} from '@koinos/gateway';
import type { FastifyInstance } from 'fastify';
import { envelope } from '../errors.js';

/**
 * `POST /gateway/v1/chat/completions` (08 §5): OpenAI-compatible, streaming pass-through,
 * authenticated by run token. Reachable only on the internal network (Caddy answers 404 for
 * `/gateway/*`). The run's pinned route decides the provider; a different `model` is `forbidden`
 * before any provider request (INV-28). Every call is reserved against the ceilings and the run
 * budget first and settled after; the kill switch refuses all of them.
 */
export function gatewayRoutes(
  app: FastifyInstance,
  deps: {
    db: Db;
    models: ModelsConfig;
    ceilings: Ceilings;
    killSwitch: boolean;
    /** `KOINOS_SERVICE_TOKEN`: authenticates the worker's System One calls. */
    serviceToken?: string;
    fetchImpl?: typeof fetch;
    pause?: GatewayPauseOptions;
    now?: () => Date;
  },
): void {
  const outcomes = gatewayRunOutcomes(deps.db, deps.now);
  // One breaker set per process (02): a provider that failed five times in a row fails fast for 30 s.
  const breakers = new Breakers();
  // System One (08 §5): service token only, never a run token; shares the chat path's breakers.
  app.post('/gateway/v1/systemone', async (req, reply) => {
    if (!verifyServiceToken(req.headers.authorization, deps.serviceToken)) {
      return reply
        .code(401)
        .header('www-authenticate', 'Bearer')
        .send(envelope('unauthenticated', 'Invalid or expired token'));
    }
    const body = SystemOneRequest.parse(req.body);
    const abort = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) abort.abort();
    });
    try {
      return await runSystemOneCall(
        {
          db: deps.db,
          models: deps.models,
          killSwitch: deps.killSwitch,
          ceilings: deps.ceilings,
          breakers,
          fetchImpl: deps.fetchImpl,
          ...(deps.now ? { now: deps.now } : {}),
          log: (entry, message) => {
            req.log.info(entry, message);
          },
        },
        {
          workspaceId: body.workspace_id,
          route: body.route,
          questions: body.questions,
          signal: abort.signal,
        },
      );
    } catch (err) {
      if (err instanceof GatewayError) throw new KoinosError(err.code, err.message, err.details);
      throw err;
    }
  });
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
      if (reply.raw.writableEnded) return;
      abort.abort();
      // A client that went away must not leave its socket open (also while a pause holds the request).
      req.raw.socket.destroy();
    });
    try {
      upstream = await runChatCall(
        {
          db: deps.db,
          models: deps.models,
          outcomes,
          killSwitch: deps.killSwitch,
          ceilings: deps.ceilings,
          breakers,
          pause: deps.pause,
          fetchImpl: deps.fetchImpl,
          ...(deps.now ? { now: deps.now } : {}),
          log: (entry, message) => {
            req.log.info(entry, message);
          },
        },
        {
          runId: auth.runId,
          workspaceId: auth.workspaceId,
          pinnedRoute: await runModelRoute(deps.db, auth),
          body: payload,
          signal: abort.signal,
        },
      );
    } catch (err) {
      if (err instanceof GatewayError) throw new KoinosError(err.code, err.message, err.details);
      throw err;
    }
    reply.hijack();
    reply.raw.writeHead(upstream.status, {
      'content-type': upstream.contentType,
      'cache-control': 'no-cache',
    });
    const stream = Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream);

    stream.on('error', () => reply.raw.destroy());
    // A client that goes away cancels the provider stream, which settles the reservation.
    reply.raw.on('close', () => stream.destroy());
    stream.pipe(reply.raw);
  });
}
