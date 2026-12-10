export interface RpcResult {
  status: number;
  body: {
    result?: {
      isError?: boolean;
      structuredContent?: Record<string, unknown> & {
        error?: { code: string; message: string };
      };
      tools?: { name: string }[];
    };
    error?: unknown;
  };
}

/** One JSON-RPC request to `/mcp` with a bearer token, the way an MCP client sends it. */
export async function rpc(
  baseUrl: string,
  token: string | null,
  method: string,
  params: Record<string, unknown> = {},
  id: string | number = 1,
): Promise<RpcResult> {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as RpcResult['body']) : {} };
}

export const callTool = (
  baseUrl: string,
  token: string,
  name: string,
  args: Record<string, unknown>,
  id: string | number = 1,
): Promise<RpcResult> => rpc(baseUrl, token, 'tools/call', { name, arguments: args }, id);
