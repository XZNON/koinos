import type { TestDb } from '@koinos/db/testing';
import type { FitKeyResolver } from '../src/auth/fit.js';
import { createTokenCache, type TokenCache } from '../src/forge/token-cache.js';
import { startApp, type ApiResponse, type TestApp } from './helpers.js';
import type { ServerOptions } from '../src/server.js';

// Structural stand-ins for the testkit's signer and fake Jira: apps/web production code may not import
// testkit, and neither may this helper, so the test files pass the testkit objects in.
export type FitOpts = Record<string, string | number | null | undefined>;
export interface Signer {
  sign(o?: FitOpts): Promise<string>;
  resolver(): FitKeyResolver;
}
export interface Jira {
  url: string;
  setMyself(token: string, name: string): void;
  failMyself(status: number | null): void;
  close(): Promise<void>;
}

export interface ForgeTestApp extends TestApp {
  signer: Signer;
  jira: Jira;
  cache: TokenCache;
  /** Calls with a fresh FIT. `path` is the full path, `/api/v1/...` or `/forge/v1/...`. */
  fit(
    method: 'GET' | 'POST',
    path: string,
    o?: {
      fit?: FitOpts;
      /** The raw Bearer token, instead of a signed one. */
      token?: string;
      userToken?: string | null;
      systemToken?: string;
      body?: unknown;
      headers?: Record<string, string>;
      cookie?: string;
    },
  ): Promise<ApiResponse>;
}

/** Token under which the fake Jira knows a person's display name. */
export const userTokenFor = (accountId: string): string => `user-token-${accountId}`;

export async function startForgeApp(
  kit: { signer: Signer; jira: Jira; appId: string },
  options: Partial<Omit<ServerOptions, 'handle'>> = {},
  t?: TestDb,
): Promise<ForgeTestApp> {
  const { signer, jira } = kit;
  const cache = createTokenCache();
  const base = await startApp(
    { forge: { appId: kit.appId, keys: signer.resolver(), cache }, ...options },
    t,
  );
  const fit: ForgeTestApp['fit'] = async (method, path, o = {}) => {
    const given = o.fit?.accountId;
    const accountId = given === undefined ? 'account-1' : given === null ? null : String(given);
    if (accountId) jira.setMyself(userTokenFor(accountId), `Name of ${accountId}`);
    const token = o.token ?? (await signer.sign({ apiBaseUrl: jira.url, ...o.fit, accountId }));
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...o.headers };
    const userToken =
      o.userToken === undefined && accountId ? userTokenFor(accountId) : o.userToken;
    if (userToken) headers['x-forge-oauth-user'] = userToken;
    if (o.systemToken) headers['x-forge-oauth-system'] = o.systemToken;
    if (o.cookie) headers.cookie = o.cookie;
    const res = await base.app.inject({
      method,
      url: path,
      headers,
      ...(o.body !== undefined ? { payload: o.body as object } : {}),
    });
    let body: unknown;
    try {
      body = res.body ? JSON.parse(res.body) : undefined;
    } catch {
      body = undefined;
    }
    return {
      status: res.statusCode,
      body,
      raw: res.body,
      headers: res.headers,
      cookies: res.cookies,
    };
  };
  return {
    ...base,
    signer,
    jira,
    cache,
    fit,
    async close() {
      await base.close();
      await jira.close();
    },
  };
}
