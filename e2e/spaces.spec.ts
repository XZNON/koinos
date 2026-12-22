import { expect, test } from '@playwright/test';

// Agent-proposed spaces (D25, #133). Needs the stack up (web on KOINOS_E2E_API_URL, ui on KOINOS_E2E_URL)
// and a fresh admin invitation link in KOINOS_E2E_BYO_INVITE_URL, as byo-agent.spec.ts. Skipped without it.
const inviteUrl = process.env.KOINOS_E2E_BYO_INVITE_URL ?? '';
const apiUrl = process.env.KOINOS_E2E_API_URL ?? 'http://localhost:3000';
test.skip(!inviteUrl, 'KOINOS_E2E_BYO_INVITE_URL is not set');

const run = Date.now().toString(36);

async function propose(token: string, args: Record<string, unknown>) {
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
      params: {
        name: 'propose_space',
        arguments: { command_key: `e2e-${run}-${crypto.randomUUID()}`, ...args },
      },
    }),
  });
  const body = (await res.json()) as {
    result?: { structuredContent?: { state?: string; proposal_id?: string } };
  };
  return body.result?.structuredContent;
}

test('an agent proposes a room, the admin sees the card and approves, the new room shows its purpose', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const houseName = `Spaces House ${run}`;
  const roomName = `Spaces Room ${run}`;
  const newRoom = `API ${run}`;

  await page.goto(inviteUrl);
  const displayName = page.getByLabel('Display name');
  if (await displayName.count()) await displayName.fill(`Admin ${run}`);
  await page.getByLabel(/Password/).fill('e2e-password-123');
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

  // The setting is at Ask.
  await page.goto('/admin?tab=houses');
  await expect(page.getByRole('radio', { name: /^Ask/ })).toBeChecked();

  await page.getByLabel('House name').fill(houseName);
  await page.getByRole('button', { name: 'Create House' }).click();
  await page.getByTestId('admin-house').getByRole('link', { name: houseName }).click();
  await page.getByLabel('Room name').fill(roomName);
  await page.getByRole('button', { name: 'Create room' }).click();
  const roomLink = page
    .getByTestId('house-room')
    .getByRole('link', { name: roomName, exact: true });
  const roomHref = (await roomLink.getAttribute('href')) ?? '';
  const roomId = roomHref.split('/rooms/')[1] ?? '';

  await page.goto('/settings');
  await page.getByLabel('Token name').fill('laptop');
  await page.getByLabel('Agent name').fill(`Claude Code ${run}`);
  await page.getByRole('button', { name: 'Create token' }).click();
  const token = ((await page.locator('code').first().textContent()) ?? '').trim();
  expect(token).toMatch(/^kp_/);

  const out = await propose(token, {
    room_id: roomId,
    rooms: [{ name: newRoom, purpose: 'The public API' }],
  });
  expect(out?.state).toBe('proposed');

  await page.goto(`/rooms/${roomId}?panel=spaces`);
  const card = page.getByTestId('space-proposal');
  await expect(card).toContainText(newRoom);
  await expect(card).toContainText('(Agent)');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card.getByRole('link', { name: `Open ${newRoom}` })).toBeVisible();
  await card.getByRole('link', { name: `Open ${newRoom}` }).click();
  await expect(page.getByTestId('room-purpose')).toContainText('The public API');
  await expect(page.getByTestId('room-purpose')).toContainText('(Agent)');
});
