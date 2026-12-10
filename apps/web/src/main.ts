import { createJiraConnector } from '@koinos/connectors';
import {
  connectorRegistry,
  loadAgentTemplates,
  setAgentTemplates,
  syncAgentDefinitions,
  DEFAULT_AGENTS_DIR,
} from '@koinos/core';
import { createDb } from '@koinos/db';
import { loadModelsConfig } from '@koinos/gateway';
import { remoteKeyResolver } from './auth/fit.js';
import { parseEnv } from './env.js';
import { buildServer } from './server.js';
import { staticDirIfBuilt } from './static.js';

async function main(): Promise<void> {
  const env = parseEnv(process.env);
  const handle = createDb(env.databaseUrl);
  // Agent definitions come from config/agents/*.yaml; a changed file adds a version (V1-15).
  const templates = loadAgentTemplates(DEFAULT_AGENTS_DIR);
  setAgentTemplates(templates);
  await syncAgentDefinitions(handle.db, templates);
  // Boot fails, naming the variable, when a configured route has no provider key.
  const models = loadModelsConfig(env.modelsConfigPath);
  const app = await buildServer({
    handle,
    models,
    publicOrigin: env.publicOrigin,
    cookieSecure: env.cookieSecure,
    logLevel: env.logLevel,
    staticDir: staticDirIfBuilt(),
    connectors: connectorRegistry([createJiraConnector()]),
    ...(env.forgeAppId
      ? { forge: { appId: env.forgeAppId, keys: remoteKeyResolver(env.forgeJwksUrl) } }
      : {}),
  });

  let stopping = false;
  const stop = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    await app.close();
    await handle.destroy();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());

  await app.listen({ host: '0.0.0.0', port: env.port });
}

main().catch((err: unknown) => {
  // Only the message: it names missing variables, never their values.
  process.stderr.write(`${err instanceof Error ? err.message : 'web failed to start'}\n`);
  process.exit(1);
});
