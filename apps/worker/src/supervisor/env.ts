/** The only variables a run's process receives (08 §3, INV-27). */
export const RUN_ENV_KEYS = [
  'KOINOS_RUN_TOKEN',
  'KOINOS_MCP_URL',
  'KOINOS_GATEWAY_URL',
  'OPENCODE_CONFIG',
  'HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'PATH',
  /** Only the `opencode serve` process gets this one. */
  'OPENCODE_SERVER_PASSWORD',
  /** Only the `opencode run --server` client gets this one. */
  'OPENCODE_PASSWORD',
] as const;

export interface RunEnvInput {
  token: string;
  /** `http://web:3000/mcp` */
  mcpUrl: string;
  /** `http://web:3000/gateway/v1` */
  gatewayUrl: string;
  /** The run directory; `home/` inside it is `HOME` and every `XDG_*_HOME`. */
  runDir: string;
  /** Path of the written `opencode.json`. */
  configPath: string;
  path?: string;
  /** Per-run server password (08 §3 step 3); set for exactly one of the two processes. */
  password?: { role: 'server' | 'client'; value: string };
}

type PasswordKey = 'OPENCODE_SERVER_PASSWORD' | 'OPENCODE_PASSWORD';
export type RunEnv = Record<Exclude<(typeof RUN_ENV_KEYS)[number], PasswordKey>, string> &
  Partial<Record<PasswordKey, string>>;

const DEFAULT_PATH = '/usr/local/bin:/usr/bin:/bin';

/**
 * Builds the child's environment from an allowlist only: nothing is inherited from the
 * supervisor, so no database URL, service token or provider key can reach a run (INV-27).
 */
export function buildRunEnv(input: RunEnvInput): RunEnv {
  const home = `${input.runDir}/home`;
  return {
    KOINOS_RUN_TOKEN: input.token,
    KOINOS_MCP_URL: input.mcpUrl,
    KOINOS_GATEWAY_URL: input.gatewayUrl,
    OPENCODE_CONFIG: input.configPath,
    HOME: home,
    XDG_CONFIG_HOME: `${home}/config`,
    XDG_DATA_HOME: `${home}/data`,
    XDG_CACHE_HOME: `${home}/cache`,
    XDG_STATE_HOME: `${home}/state`,
    PATH: input.path ?? DEFAULT_PATH,
    ...(input.password?.role === 'server'
      ? { OPENCODE_SERVER_PASSWORD: input.password.value }
      : {}),
    ...(input.password?.role === 'client' ? { OPENCODE_PASSWORD: input.password.value } : {}),
  };
}
