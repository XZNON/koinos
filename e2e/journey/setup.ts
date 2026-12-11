/**
 * Journey setup (S14b, 10 section 8; orchestrator rulings 3 and 5 on #49). Only real paths are used:
 * Forge lifecycle and UI calls carry testkit-minted FITs (the fake Forge signs them, web verifies them
 * against its JWKS), and the person's standalone account is made by redeeming a real account link.
 * No SQL seeding. What is seeded is listed in the header of journey.spec.ts.
 */
const REQUIRED = ['KOINOS_E2E_URL', 'KOINOS_JOURNEY_FORGE_URL'] as const;

export function journeyEnv(): { webUrl: string; forgeUrl: string } {
  const missing = REQUIRED.filter((n) => !process.env[n]);
  if (missing.length > 0) {
    throw new Error(`The journey needs these environment variables: ${missing.join(', ')}`);
  }
  return {
    webUrl: process.env.KOINOS_E2E_URL!.replace(/\/$/, ''),
    forgeUrl: process.env.KOINOS_JOURNEY_FORGE_URL!.replace(/\/$/, ''),
  };
}

/** The apiBaseUrl a FIT names: the fake Forge as web reaches it on the compose network. */
export const FORGE_API_BASE = 'http://fakeforge:4020';

export interface Site {
  installationId: string;
  cloudId: string;
  siteUrl: string;
}

export async function mintFit(
  forgeUrl: string,
  options: Record<string, string | number | null>,
): Promise<string> {
  const res = await fetch(`${forgeUrl}/fit`, {
    method: 'POST',
    body: JSON.stringify({ apiBaseUrl: FORGE_API_BASE, ...options }),
  });
  if (!res.ok) throw new Error(`fake Forge /fit answered ${res.status}`);
  return ((await res.json()) as { token: string }).token;
}

export async function control(forgeUrl: string, path: string, body: unknown): Promise<void> {
  const res = await fetch(`${forgeUrl}/control/${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`fake Forge control ${path} answered ${res.status}`);
}

/** The Forge `installed` lifecycle call, as Forge makes it: a FIT with no principal. */
export async function install(webUrl: string, forgeUrl: string, site: Site): Promise<void> {
  const token = await mintFit(forgeUrl, {
    ...site,
    accountId: null,
    moduleKey: 'koinos-installed',
  });
  const res = await fetch(`${webUrl}/forge/v1/lifecycle/installed`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: '{}',
  });
  if (res.status !== 204) throw new Error(`installed answered ${res.status}`);
}

/** A person's call from Forge UI: a FIT with a principal and the user's token. */
export async function forgeCall(
  webUrl: string,
  forgeUrl: string,
  site: Site,
  accountId: string,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  const token = await mintFit(forgeUrl, { ...site, accountId });
  const res = await fetch(`${webUrl}/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'x-forge-oauth-user': `user-token-${accountId}`,
      'content-type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : null };
}

/** A fresh command key for one intended command (a version 7 shaped UUID, as the API validates). */
export const commandKey = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

/** `POST /account-links` as the Forge person; returns the standalone link to open in a browser. */
export async function accountLink(
  webUrl: string,
  forgeUrl: string,
  site: Site,
  accountId: string,
): Promise<string> {
  const res = await forgeCall(webUrl, forgeUrl, site, accountId, 'POST', '/account-links', {
    commandKey: commandKey(),
  });
  if (res.status !== 201) throw new Error(`account-links answered ${res.status}`);
  return (res.body as { url: string }).url;
}
