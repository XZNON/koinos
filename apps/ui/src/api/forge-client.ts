import { ApiError, type ApiClient, type Transport, createClient } from './client.js';
import type { PersonaStore } from './persona-store.js';

/** The part of `@forge/bridge` `invokeRemote` that the client uses. */
export type InvokeRemote = (input: {
  path: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
}) => Promise<{ status: number; body?: unknown }>;

/**
 * The Forge ApiClient: every call is `invokeRemote` with the same `/api/v1` paths (09 §2, 10 §6).
 * Forge signs the call with a FIT, so there is no CSRF header and no cookie, and the Custom UI
 * never calls `fetch`. While a persona is set (demo mode, 10 §7) each call carries
 * `X-Koinos-Act-As`; a 404 means the server no longer allows it, so the persona is dropped.
 */
export function createForgeClient(invoke: InvokeRemote, persona?: PersonaStore): ApiClient {
  const transport: Transport = async (method, path, body) => {
    const actingAs = persona?.get() ?? null;
    const response = await invoke({
      path: `/api/v1${path}`,
      method,
      ...(body === undefined ? {} : { body }),
      ...(actingAs === null ? {} : { headers: { 'X-Koinos-Act-As': actingAs } }),
    });
    // invokeRemote can resolve with an error object instead of throwing; no status means failure.
    if (typeof response.status !== 'number') {
      throw new ApiError('internal', 'Something went wrong. Try again.', 0);
    }
    if (response.status === 404 && actingAs !== null && persona?.get() === actingAs) {
      persona.set(null);
    }
    return { status: response.status, json: () => Promise.resolve(response.body) };
  };
  return createClient(transport);
}
