import { ApiError, type ApiClient, type Transport, createClient } from './client.js';

/** The part of `@forge/bridge` `invokeRemote` that the client uses. */
export type InvokeRemote = (input: {
  path: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
}) => Promise<{ status: number; body?: unknown }>;

/**
 * The Forge ApiClient: every call is `invokeRemote` with the same `/api/v1` paths (09 §2, 10 §6).
 * Forge signs the call with a FIT, so there is no CSRF header and no cookie, and the Custom UI
 * never calls `fetch`.
 */
export function createForgeClient(invoke: InvokeRemote): ApiClient {
  const transport: Transport = async (method, path, body) => {
    const response = await invoke({
      path: `/api/v1${path}`,
      method,
      ...(body === undefined ? {} : { body }),
    });
    // invokeRemote can resolve with an error object instead of throwing; no status means failure.
    if (typeof response.status !== 'number') {
      throw new ApiError('internal', 'Something went wrong. Try again.', 0);
    }
    return { status: response.status, json: () => Promise.resolve(response.body) };
  };
  return createClient(transport);
}
