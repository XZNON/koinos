import {
  TEST_APP_ID,
  createFitSigner,
  startFakeJira,
  type FakeJira,
  type FitOptions,
  type FitSigner,
} from '@koinos/testkit';
import type { TestDb } from '@koinos/db/testing';
import { createTokenCache, type TokenCache } from '../src/forge/token-cache.js';
import { startApp, type ApiResponse, type TestApp } from './helpers.js';
import type { ServerOptions } from '../src/server.js';

export interface ForgeTestApp extends TestApp {
  signer: FitSigner;
  jira: FakeJira;
  cache: TokenCache;
  /** Calls with a fresh FIT. `path` is the full path, `/api/v1/...` or `/forge/v1/...`. */
  fit(
    method: 'GET' | 'POST',
    path: string,
    o?: {
      fit?: FitOptions;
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
  options: Partial<Omit<ServerOptions, 'handle'>> = {},
  t?: TestDb,
): Promise<ForgeTestApp> {
  const signer = await createFitSigner();
  const jira = await startFakeJira();
  const cache = createTokenCache();
  const base = await startApp(
    { forge: { appId: TEST_APP_ID, keys: signer.resolver(), cache }, ...options },
    t,
  );
  const fit: ForgeTestApp['fit'] = async (method, path, o = {}) => {
    const accountId = o.fit?.accountId === undefined ? 'account-1' : o.fit.accountId;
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
