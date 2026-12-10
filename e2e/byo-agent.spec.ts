import { expect, test } from '@playwright/test';

// Journey step 14 (10 §8): a person connects their own agent. Needs the stack up (web on
// KOINOS_E2E_API_URL, ui on KOINOS_E2E_URL; no worker is needed) and a fresh admin invitation:
//   KOINOS_E2E_BYO_INVITE_URL  the link printed by `koinos invite-admin` (single use)
//   KOINOS_E2E_API_URL         the web process, default http://localhost:3000 (`/mcp` is not proxied by the ui)
// The MCP client is plain JSON-RPC over fetch with the Bearer header, as an MCP client sends it.
// Skipped when the link is unset. Local only.
const inviteUrl = process.env.KOINOS_E2E_BYO_INVITE_URL ?? '';
const apiUrl = process.env.KOINOS_E2E_API_URL ?? 'http://localhost:3000';
test.skip(!inviteUrl, 'KOINOS_E2E_BYO_INVITE_URL is not set');

const run = Date.now().toString(36);
const password = 'e2e-password-123';

async function mcp(token: string, name: string, args: Record<string, unknown>) {
  const res = await fetch(`${apiUrl}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: { command_key: `e2e-${run}-${crypto.randomUUID()}`, ...args } },
    }),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text
      ? (JSON.parse(text) as { result?: { structuredContent?: { attempt_no?: number } } })
      : {},
  };
}

test('byo agent: create a token, the agent claims a task, the page shows it active, revoke gives 401', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const agentName = `Claude Code ${run}`;
  const houseName = `Byo House ${run}`;
  const roomName = `Byo Room ${run}`;
  const title = `Fix the footer ${run}`;

  await page.goto(inviteUrl);
  // An invitation that carries an email has no Display name field.
  const displayName = page.getByLabel('Display name');
  if (await displayName.count()) await displayName.fill(`Admin ${run}`);
  await page.getByLabel(/Password/).fill(password);
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

  // Settings: create the token. The secret and the MCP snippets are shown once and then dropped.
  await page.goto('/settings');
  await page.getByLabel('Token name').fill('laptop');
  await page.getByLabel('Agent name').fill(agentName);
  await page.getByRole('button', { name: 'Create token' }).click();
  await expect(page.getByText('It is shown only once.')).toBeVisible();
  const token = ((await page.locator('code').first().textContent()) ?? '').trim();
  expect(token).toMatch(/^kp_/);
  await expect(page.getByText('claude mcp add --transport http').first()).toBeVisible();
  await page.getByRole('button', { name: 'I have copied it' }).click();
  await expect(page.getByText(token)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(token)).toHaveCount(0);
  await expect(page.getByText('laptop')).toBeVisible();

  // A House, a room and an unassigned task, all through the UI.
  await page.goto('/admin?tab=houses');
  await page.getByLabel('House name').fill(houseName);
  await page.getByRole('button', { name: 'Create House' }).click();
  await page.getByTestId('admin-house').getByRole('link', { name: houseName }).click();
  await page.getByLabel('Room name').fill(roomName);
  await page.getByRole('button', { name: 'Create room' }).click();
  const roomLink = page
    .getByTestId('house-room')
    .getByRole('link', { name: roomName, exact: true });
  await expect(roomLink).toBeVisible();
  const roomHref = (await roomLink.getAttribute('href')) ?? '';
  await page.goto(`${roomHref}?panel=tasks`);
  const panel = page.getByRole('complementary', { name: 'Tasks' });
  await panel.getByLabel('Title').fill(title);
  await panel.getByLabel('Brief').fill('The footer overlaps the cookie banner');
  await panel.getByLabel('Expected result').fill('A fixed footer');
  await panel.getByRole('button', { name: 'Create task' }).click();
  await panel.getByRole('link', { name: title }).click();
  await expect(page.getByTestId('task-status')).toContainText('Unassigned');
  const taskId = page.url().split('/tasks/')[1]?.split(/[?#]/)[0] ?? '';
  expect(taskId).toMatch(/^[0-9a-f-]{36}$/);

  // The person's agent lists its tools, then claims the task.
  const claimed = await mcp(token, 'claim_task', { task_id: taskId });
  expect(claimed.status).toBe(200);
  expect(claimed.body.result?.structuredContent?.attempt_no).toBe(1);
  await page.reload();
  await expect(page.getByTestId('task-status')).toContainText('Active');
  await expect(page.getByText(agentName).first()).toBeVisible();

  // Revoke: the next call is 401.
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByText('Revoked')).toBeVisible();
  const after = await mcp(token, 'renew_lease', { task_id: taskId, attempt_no: 1 });
  expect(after.status).toBe(401);
});
