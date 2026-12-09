import { describe, expect, it } from 'vitest';
import { buildOpencodeConfig } from './opencode-config.js';

describe('buildOpencodeConfig', () => {
  const config = buildOpencodeConfig('turns.default', {
    contextWindow: 128000,
    maxOutputTokens: 16000,
  });

  it('deep-equals the 08 §3 JSON for a sample route', () => {
    expect(config).toEqual({
      $schema: 'https://opencode.ai/config.json',
      share: 'disabled',
      autoupdate: false,
      model: 'koinos/turns.default',
      instructions: ['context.md'],
      provider: {
        koinos: {
          npm: '@ai-sdk/openai-compatible',
          name: 'Koinos gateway',
          options: { baseURL: '{env:KOINOS_GATEWAY_URL}', apiKey: '{env:KOINOS_RUN_TOKEN}' },
          models: {
            'turns.default': {
              tool_call: true,
              temperature: false,
              reasoning: true,
              limit: { context: 128000, output: 16000 },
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
      tools: {
        bash: false,
        edit: false,
        write: false,
        read: false,
        grep: false,
        glob: false,
        list: false,
        patch: false,
        multiedit: false,
        webfetch: false,
        websearch: false,
        todowrite: false,
        todoread: false,
        task: false,
        skill: false,
        codesearch: false,
        lsp: false,
        question: false,
      },
      experimental: {
        full_codemode: false,
        codemode_vm: false,
        codemode_repl: false,
        codemode_agents: false,
        opencode_api: false,
      },
    });
  });

  it('every built-in tool is false and secrets appear only as {env:...}', () => {
    const tools = (config as { tools: Record<string, boolean> }).tools;
    expect(Object.values(tools).every((v) => v === false)).toBe(true);
    const text = JSON.stringify(config);
    expect(text).not.toMatch(/kr_|Bearer [A-Za-z0-9]/);
    expect(text.match(/\{env:[A-Z_]+\}/g)).toHaveLength(4);
  });
});
