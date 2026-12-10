/** The JSON-RPC request ID of a `tools/call`, used as the idempotency sequence (07, INV-24). */
export type CallId = string | number;

export function receiptKey(runId: string, jsonRpcId: CallId): string {
  return `run:${runId}:${String(jsonRpcId)}`;
}
