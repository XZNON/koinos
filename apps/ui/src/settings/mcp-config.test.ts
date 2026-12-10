import { describe, expect, it } from 'vitest';
import { claudeAddCommand, mcpJsonBlock } from './mcp-config.js';

const URL = 'https://koinos.example/mcp';

describe('MCP config snippets', () => {
  it('renders the claude mcp add line with the URL and the bearer', () => {
    expect(claudeAddCommand(URL, 'kp_abc')).toBe(
      'claude mcp add --transport http koinos https://koinos.example/mcp --header "Authorization: Bearer kp_abc"',
    );
  });

  it('renders a parseable .mcp.json block', () => {
    expect(JSON.parse(mcpJsonBlock(URL, 'kp_abc'))).toEqual({
      mcpServers: {
        koinos: { type: 'http', url: URL, headers: { Authorization: 'Bearer kp_abc' } },
      },
    });
  });
});
