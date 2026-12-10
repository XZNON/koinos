import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  EMPTY_CONNECTOR_REGISTRY,
  isKoinosError,
  type ConnectorRegistry,
  type Db,
  type PatAuth,
} from '@koinos/core';
import { toolError } from '../errors.js';
import { INPUT_MAX_BYTES, type RunRateLimiter } from '../limits.js';
import { PAT_TOOLS } from './tools/index.js';

export interface PatMcpDeps {
  db: Db;
  /** Keyed by PAT id; built with the PAT limit. */
  limiter: RunRateLimiter;
  /** The registered connectors; propose_send needs Jira (09 C-4). Defaults to none. */
  connectors?: ConnectorRegistry;
  /** Structured log sink: tool, agent principal, pat id, latency and outcome only (V1-53). */
  log?: (entry: PatMcpLogEntry) => void;
}

export interface PatMcpLogEntry {
  tool: string;
  principalId: string;
  patId: string;
  ms: number;
  outcome: string;
}

/**
 * Serves one stateless Streamable HTTP request for an authenticated PAT (07). `tools/list` is the
 * PAT-marked tools that are implemented; anything else is `forbidden` (INV-07). The identity comes
 * from the verified token only (INV-01); tool inputs are strict and carry no principal.
 */
export async function handlePatMcpRequest(
  deps: PatMcpDeps,
  auth: PatAuth,
  req: IncomingMessage,
  res: ServerResponse,
  body: unknown,
): Promise<void> {
  const server = new Server({ name: 'koinos', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: PAT_TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const started = Date.now();
    const emit = (outcome: string): void =>
      deps.log?.({
        tool: name,
        principalId: auth.agent.principalId,
        patId: auth.patId,
        ms: Date.now() - started,
        outcome,
      });
    try {
      const tool = PAT_TOOLS.find((t) => t.name === name);
      if (!tool) {
        emit('forbidden');
        return toolError('forbidden', 'This tool is not available to a personal access token');
      }
      if (!deps.limiter.take(auth.patId)) {
        emit('rate_limited');
        return toolError('rate_limited', 'Too many calls; slow down');
      }
      const args: unknown = request.params.arguments ?? {};
      if (Buffer.byteLength(JSON.stringify(args)) > INPUT_MAX_BYTES) {
        emit('limit_exceeded');
        return toolError('limit_exceeded', 'The input is too large');
      }
      const result = await tool.call({
        db: deps.db,
        auth,
        args,
        now: new Date(),
        connectors: deps.connectors ?? EMPTY_CONNECTOR_REGISTRY,
      });
      emit('ok');
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result) }],
        structuredContent: result as Record<string, unknown>,
      };
    } catch (err) {
      emit(isKoinosError(err) ? err.code : 'error');
      return toolError(err);
    }
  });

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
