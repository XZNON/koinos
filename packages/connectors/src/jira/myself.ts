import { jiraGet, type JiraGetOptions } from './http.js';

export type MyselfResult = { ok: true; displayName: string } | { ok: false };

/**
 * `GET {apiBaseUrl}/rest/api/3/myself` with the person's user token, for the principal's display
 * name (09 §2.2 step 3). Any failure is `{ ok: false }`: the caller never invents a name.
 */
export async function fetchMyself(
  apiBaseUrl: string,
  userToken: string,
  opts: Omit<JiraGetOptions, 'token'> = {},
): Promise<MyselfResult> {
  const res = await jiraGet(`${apiBaseUrl.replace(/\/+$/, '')}/rest/api/3/myself`, '/myself', {
    ...opts,
    token: userToken,
  });
  if (res?.status !== 200 || typeof res.body !== 'object' || res.body === null)
    return { ok: false };
  const name = (res.body as { displayName?: unknown }).displayName;
  if (typeof name !== 'string' || name.trim() === '') return { ok: false };
  return { ok: true, displayName: name.trim().slice(0, 100) };
}
