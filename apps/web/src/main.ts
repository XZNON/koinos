import { createJiraConnector } from '@koinos/connectors';
import {
  connectorRegistry,
  FaultStore,
  loadAgentTemplates,
  setAgentTemplates,
  syncAgentDefinitions,
  DEFAULT_AGENTS_DIR,
  setRunBudgetMicrousd,
  sweepDispatching,
  sweepPendingTransfers,
} from '@koinos/core';
import { createDb } from '@koinos/db';
import { clearStaleReservations, loadModelsConfig, routesInUse } from '@koinos/gateway';
import { remoteKeyResolver } from './auth/fit.js';
import { parseEnv } from './env.js';
import { createTokenCache } from './forge/token-cache.js';
import { WEB_HANDLERS } from './jobs/handlers/index.js';
import { startJobLoop, type JobLoop } from './jobs/loop.js';
import { buildServer } from './server.js';
import { staticDirIfBuilt } from './static.js';

async function main(): Promise<void> {
  const processStartedAt = new Date();
  const env = parseEnv(process.env);
  const handle = createDb(env.databaseUrl);
  // Agent definitions come from config/agents/*.yaml; a changed file adds a version (V1-15).
  const templates = loadAgentTemplates(DEFAULT_AGENTS_DIR);
  setAgentTemplates(templates);
  await syncAgentDefinitions(handle.db, templates);
  setRunBudgetMicrousd(env.runBudgetMicrousd);
  // Boot fails, naming the variable, when a route in use has no provider key (12 �2).
  const agentRoutes = templates.map((t) => t.model_route);
  const models = loadModelsConfig(env.modelsConfigPath, process.env, {
    inUse: (file) =>
      routesInUse(file, [
        ...agentRoutes,
        // A person may choose a selectable route for a role (D24), so its provider key is required too.
        ...Object.entries(file.routes)
          .filter(([, r]) => r.selectable)
          .map(([name]) => name),
      ]),
  });
  // `web` is the only gateway process, so no reservation survives a restart (ruling 5 on #23).
  await clearStaleReservations(handle.db, new Date());
  // One store: the Jira connector consults it and `/demo/faults` arms it (DN-15).
  const faults = new FaultStore();
  const registry = connectorRegistry([createJiraConnector({ replyFilter: faults.filter })]);
  const cache = createTokenCache();
  const app = await buildServer({
    handle,
    models,
    serviceToken: env.serviceToken,
    spend: {
      workspaceCeilingMicrousd: env.workspaceCeilingMicrousd,
      globalCeilingMicrousd: env.globalCeilingMicrousd,
      killSwitch: env.killSwitch,
    },
    publicOrigin: env.publicOrigin,
    cookieSecure: env.cookieSecure,
    trustProxyHops: env.trustProxyHops,
    logLevel: env.logLevel,
    staticDir: staticDirIfBuilt(),
    connectors: registry,
    demoModeAllowed: env.demoModeAllowed,
    faults,
    ...(env.forgeAppId
      ? { forge: { appId: env.forgeAppId, keys: remoteKeyResolver(env.forgeJwksUrl), cache } }
      : {}),
  });

  // A send still `dispatching` from before this process lost its request (INV-17): unknown + P0.
  await sweepDispatching(handle.db, processStartedAt);
  // A transfer waiting on a target that is already quiet settles now (S8b).
  await sweepPendingTransfers(handle.db);

  let stopping = false;
  const running: { loop?: JobLoop } = {};
  const stop = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    await running.loop?.stop();
    await app.close();
    await handle.destroy();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());

  await app.listen({ host: '0.0.0.0', port: env.port });
  running.loop = startJobLoop({
    deps: { db: handle.db, registry, cache },
    handlers: WEB_HANDLERS,
    onError: (err) =>
      app.log.error({ err: err instanceof Error ? err.message : 'job failed' }, 'web job failed'),
  });
}

main().catch((err: unknown) => {
  // Only the message: it names missing variables, never their values.
  process.stderr.write(`${err instanceof Error ? err.message : 'web failed to start'}\n`);
  process.exit(1);
});
