/** The MCP client configuration for a personal access token (07 §Bearers, V1-46). Pure text. */

export const MCP_SERVER_NAME = 'koinos';

/** The `claude mcp add` line; the token is shown once, so it is part of the copied text. */
export function claudeAddCommand(mcpUrl: string, token: string): string {
  return `claude mcp add --transport http ${MCP_SERVER_NAME} ${mcpUrl} --header "Authorization: Bearer ${token}"`;
}

/** The `.mcp.json` block for any client that reads project configuration. */
export function mcpJsonBlock(mcpUrl: string, token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [MCP_SERVER_NAME]: {
          type: 'http',
          url: mcpUrl,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}
