import { createHash } from 'node:crypto';

/** JSON with object keys sorted recursively and `undefined` members dropped, so equal values serialize equally. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const s = JSON.stringify(value);
    return s === undefined ? 'null' : s;
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** SHA-256 of canonical `{routeId, params, body without commandKey}` (06 §Idempotency). */
export function fingerprint(input: {
  routeId: string;
  params?: Record<string, unknown>;
  body?: Record<string, unknown>;
}): Buffer {
  const body = { ...input.body };
  delete body.commandKey;
  return createHash('sha256')
    .update(canonicalJson({ routeId: input.routeId, params: input.params ?? {}, body }))
    .digest();
}
