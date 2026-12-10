export interface RouteLimits {
  contextWindow: number;
  maxOutputTokens: number;
}

const DISABLED_TOOLS = [
  'bash',
  'edit',
  'write',
  'read',
  'grep',
  'glob',
  'list',
  'patch',
  'multiedit',
  'webfetch',
  'websearch',
  'todowrite',
  'todoread',
  'task',
  'skill',
  'codesearch',
  'lsp',
  'question',
];

/**
 * The exact OpenCode 2.0.23 config of 08 §3. Secrets appear only as `{env:...}` references that
 * OpenCode substitutes from the allowlisted environment; the file holds none.
 */
export function buildOpencodeConfig(modelRoute: string, limits: RouteLimits): object {
  return {
    $schema: 'https://opencode.ai/config.json',
    share: 'disabled',
    autoupdate: false,
    model: `koinos/${modelRoute}`,
    instructions: ['context.md'],
    provider: {
      koinos: {
        npm: '@ai-sdk/openai-compatible',
        name: 'Koinos gateway',
        options: { baseURL: '{env:KOINOS_GATEWAY_URL}', apiKey: '{env:KOINOS_RUN_TOKEN}' },
        models: {
          [modelRoute]: {
            tool_call: true,
            temperature: false,
            reasoning: true,
            limit: { context: limits.contextWindow, output: limits.maxOutputTokens },
          },
        },
      },
    },
    mcp: {
      koinos: {
        type: 'remote',
        url: '{env:KOINOS_MCP_URL}',
        enabled: true,
        headers: { Authorization: 'Bearer {env:KOINOS_RUN_TOKEN}' },
      },
    },
    tools: Object.fromEntries(DISABLED_TOOLS.map((t) => [t, false])),
    experimental: {
      full_codemode: false,
      codemode_vm: false,
      codemode_repl: false,
      codemode_agents: false,
      opencode_api: false,
    },
  };
}
