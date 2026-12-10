import { claimRun, postMessageCommand, type ConnectorRegistry } from '../../core/src/index.js';
import type { Db, DbHandle } from '@koinos/db';
import {
  loadModelsConfig,
  type GatewayPauseOptions,
  type ModelsConfig,
} from '../../gateway/src/index.js';
import { fileURLToPath } from 'node:url';
import { buildServer } from '../../../apps/web/src/server.js';
import type { AddressInfo } from 'node:net';
import { roomWithMaster, type RoomWithMaster } from './fixtures/index.js';

// Not part of the testkit build. Imports the sources of core, gateway and web by relative path: a
// declared dependency would make a cycle (core and web depend on testkit). Import it as `@koinos/testkit/web-app`.

export interface WebApp {
  /** Origin of the listening server, e.g. `http://127.0.0.1:41234`. */
  url: string;
  /** Open sockets of the server right now. */
  connections(): Promise<number>;
  close(): Promise<void>;
}

const FAKE_MODELS = fileURLToPath(new URL('../../../config/models.fake.yaml', import.meta.url));

/** The fake-provider routes of `config/models.fake.yaml` pointed at a running fake provider. */
export function fakeModels(
  provider: { url: string; apiKey: string },
  provider2: { url: string; apiKey: string } = { url: 'http://127.0.0.1:1/v1', apiKey: 'unused' },
): ModelsConfig {
  return loadModelsConfig(FAKE_MODELS, {
    KOINOS_FAKE_PROVIDER_URL: provider.url,
    KOINOS_FAKE_PROVIDER_KEY: provider.apiKey,
    KOINOS_FAKE_PROVIDER2_URL: provider2.url,
    KOINOS_FAKE_PROVIDER2_KEY: provider2.apiKey,
  });
}

/** `apps/web` listening on a free local port, for integration tests of the bridge, gateway and worker. */
export async function startWebApp(
  handle: DbHandle,
  options: {
    models?: ModelsConfig;
    serviceToken?: string;
    connectors?: ConnectorRegistry;
    logStream?: NodeJS.WritableStream;
    /** Pause settings of the gateway; tests inject a fast sleep. */
    gateway?: GatewayPauseOptions;
    spend?: {
      workspaceCeilingMicrousd: number;
      globalCeilingMicrousd: number;
      killSwitch: boolean;
    };
  } = {},
): Promise<WebApp> {
  const app = await buildServer({
    handle,
    publicOrigin: 'http://localhost:5173',
    cookieSecure: false,
    ...(options.logStream
      ? { logLevel: 'info', logStream: options.logStream }
      : { logLevel: 'silent' }),
    ...(options.models ? { models: options.models } : {}),
    ...(options.serviceToken ? { serviceToken: options.serviceToken } : {}),
    ...(options.connectors ? { connectors: options.connectors } : {}),
    ...(options.spend ? { spend: options.spend } : {}),
    ...(options.gateway ? { gateway: options.gateway } : {}),
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = (app.server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    connections: () =>
      new Promise((resolve, reject) =>
        app.server.getConnections((err, n) => (err ? reject(err) : resolve(n))),
      ),
    close: () => app.close(),
  };
}

export interface ClaimedRun {
  fixture: RoomWithMaster;
  runId: string;
  requestId: string;
  messageId: string;
  /** The bearer token minted at claim. */
  token: string;
}

const commandKey = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

/** A room with a master, one mention of it, and the run claimed (token minted, manifest written). */
export async function claimedRun(
  db: Db,
  options: { fixture?: RoomWithMaster; text?: string } = {},
): Promise<ClaimedRun> {
  const fixture = options.fixture ?? (await roomWithMaster(db));
  const out = await postMessageCommand(db, fixture.person.actor, fixture.roomId, {
    commandKey: commandKey(),
    body: options.text ?? 'what is the plan?',
    addressedIds: [fixture.masterAgentId],
  });
  const request = out.body.replyRequests[0];
  const run = await db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', request?.id ?? '')
    .executeTakeFirstOrThrow();
  const claimed = await claimRun(db, run.id);
  if (claimed.status !== 'claimed') throw new Error(`claim: ${claimed.status}`);
  return {
    fixture,
    runId: run.id,
    requestId: request?.id ?? '',
    messageId: out.body.message.id,
    token: claimed.token,
  };
}

export { createTestDb, type TestDb } from '@koinos/db/testing';
