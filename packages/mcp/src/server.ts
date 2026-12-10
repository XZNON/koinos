import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  EMPTY_CONNECTOR_REGISTRY,
  isKoinosError,
  markRunReady,
  recordBridgeLateResult,
  type ConnectorRegistry,
  type Db,
  type RunAuth,
} from '@koinos/core';
import { toolError } from './errors.js';
import { RunRateLimiter, INPUT_MAX_BYTES } from './limits.js';
import { TOOLS, toolsFor } from './tools/index.js';

/** Tools whose `fenced` refusal is kept as `attempt.late_result` evidence (07 Calls). */
const ATTEMPT_BOUND = ['checkpoint', 'report', 'request_input', 'delegate', 'ask'];

export interface McpDeps {
  db: Db;
  limiter: RunRateLimiter;
  /** The registered connectors; `propose_send` needs Jira (09 C-4). Defaults to none. */
  connectors?: ConnectorRegistry;
  /** Structured log sink: tool, principal, run, latency and outcome only (V1-53). */
  log?: (entry: McpLogEntry) => void;
}

export interface McpLogEntry {
  tool: string;
  principalId: string;
  runId: string;
  ms: number;
  outcome: string;
}

/**
 * Serves one stateless Streamable HTTP request for an authenticated run (07). A fresh server per
 * request carries the run's identity in its closure; nothing is kept between requests.
 * The first authenticated request moves the run `starting → running` (readiness).
 */
export async function handleMcpRequest(
  deps: McpDeps,
  auth: RunAuth,
  req: IncomingMessage,
  res: ServerResponse,
  body: unknown,
): Promise<void> {
  if (auth.state === 'starting') await markRunReady(deps.db, auth.runId);
  const granted = toolsFor(auth.toolGrant);
  const server = new Server({ name: 'koinos', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: granted.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const name = request.params.name;
    const started = Date.now();
    const tool = TOOLS.find((t) => t.name === name);
    const emit = (outcome: string): void =>
      deps.log?.({
        tool: name,
        principalId: auth.agentPrincipalId,
        runId: auth.runId,
        ms: Date.now() - started,
        outcome,
      });
    try {
      // INV-07: a call outside the tool list is forbidden, whatever the model asks for.
      if (!tool || !granted.includes(tool)) {
        emit('forbidden');
        return toolError('forbidden', 'This tool is not available to this run');
      }
      if (!deps.limiter.take(auth.runId)) {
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
        callId: extra.requestId,
        connectors: deps.connectors ?? EMPTY_CONNECTOR_REGISTRY,
      });
      emit('ok');
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result) }],
        structuredContent: result as Record<string, unknown>,
      };
    } catch (err) {
      // INV-18: a fenced write from an attempt-bound tool changed nothing; keep it as evidence.
      if (isKoinosError(err) && err.code === 'fenced' && ATTEMPT_BOUND.includes(name)) {
        await recordBridgeLateResult(deps.db, {
          runId: auth.runId,
          callId: extra.requestId,
          tool: name,
          args: request.params.arguments ?? {},
        }).catch(() => undefined);
      }
      const out = toolError(err);
      emit(isKoinosError(err) ? err.code : 'error');
      return out;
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
