/**
 * Ports of 02 (Harness and model). The worker implements `Supervisor`; the gateway implements
 * `ModelClient`. Declared here so core and the apps agree on the shape without a dependency.
 */
export interface SupervisorStartInput {
  runId: string;
  /** The run token, handed over once at claim. */
  token: string;
  context: string;
  modelRoute: string;
  triggerPrompt: string;
}

export interface SupervisorExit {
  /** Process exit code, or null when killed by a signal. */
  code: number | null;
  signal: string | null;
  /** Why the supervisor stopped the process itself; absent when the process ended on its own. */
  reason?: 'start_timeout' | 'wall_clock' | 'revoked' | 'stopped';
  /** In-memory tail (at most 8 KB) of the last assistant text; set only for a non-clean exit. */
  tail?: string;
}

export interface Supervisor {
  /** Spawns one disposable harness process for a claimed run and resolves when it has exited. */
  run(input: SupervisorStartInput): Promise<SupervisorExit>;
  /** SIGTERM, then SIGKILL after the grace period; resolves when the process is gone. */
  stop(runId: string): Promise<SupervisorExit | null>;
}

export interface ModelRequest {
  route: string;
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  maxTokens?: number;
}

export interface ModelClient {
  complete(
    request: ModelRequest,
  ): Promise<{ text: string; usage?: { inputTokens: number; outputTokens: number } }>;
}
