import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// One tab must stay far below the 300/min per-principal limit (issue #76; under act-as every
// persona counts against the real person). Counts the browser's own API requests per minute.
// Needs the stack up and a fresh admin invitation, like skeleton.spec.ts:
//   KOINOS_E2E_INVITE_URL  the link printed by `koinos invite-admin`
//   KOINOS_E2E_EMAIL       the `--email` that invitation was created for
// Budgets: idle <= 60/min and active <= 120/min. After the fix the measured numbers are far lower;
// the budgets are the ceilings the issue names, kept so a new poller cannot slip in unnoticed.
const IDLE_BUDGET = 60;
const ACTIVE_BUDGET = 120;
const WINDOW_MS = 60_000;

const inviteUrl = process.env.KOINOS_E2E_INVITE_URL;
const email = process.env.KOINOS_E2E_EMAIL ?? '';
test.skip(!inviteUrl || !email, 'KOINOS_E2E_INVITE_URL and KOINOS_E2E_EMAIL are not set');

/** A UUIDv7, which is what the API's commandKey requires. */
function uuidV7(): string {
  const b = randomBytes(16);
  b.writeUIntBE(Date.now(), 0, 6);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

function counter(page: Page) {
  const counts = new Map<string, number>();
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith('/api/')) return;
    const key = `${request.method()} ${url.pathname.replace(UUID, ':id')}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return {
    reset: () => counts.clear(),
    total: () => [...counts.values()].reduce((a, b) => a + b, 0),
    top: () =>
      [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([key, n]) => `${String(n).padStart(4)}  ${key}`)
        .join('\n'),
  };
}

test('one tab stays inside the request budget, idle and active', async ({ page }) => {
  test.setTimeout(300_000);
  const requests = counter(page);

  await page.goto(inviteUrl ?? '');
  await page.getByLabel(/Password/).fill('e2e-password-123');
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

  const api = async <T>(method: 'GET' | 'POST', path: string, data?: unknown): Promise<T> => {
    const response = await page.request.fetch(`/api/v1${path}`, {
      method,
      headers: { 'X-Koinos-Csrf': '1', Origin: new URL(page.url()).origin },
      data,
    });
    expect(response.status(), `${path} ${await response.text()}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const house = await api<{ id: string }>('POST', '/houses', {
    commandKey: uuidV7(),
    name: 'Rate house',
  });
  const room = await api<{ id: string; controlGeneration: number }>('POST', '/rooms', {
    commandKey: uuidV7(),
    houseId: house.id,
    kind: 'room',
    name: 'Rate room',
    memberIds: [],
    agentIds: [],
  });
  const task = await api<{ id: string }>('POST', `/rooms/${room.id}/tasks`, {
    commandKey: uuidV7(),
    controlGeneration: room.controlGeneration,
    kind: 'work',
    title: 'Measure requests',
    brief: 'Count them',
    expectedResult: 'A number',
  });

  // Idle: the room open, nobody typing.
  await page.goto(`/rooms/${room.id}`);
  await expect(page.getByRole('heading', { name: 'Rate room' })).toBeVisible();
  requests.reset();
  await page.waitForTimeout(WINDOW_MS);
  const idle = requests.total();
  console.log(`IDLE ${idle}/min\n${requests.top()}`);

  // Active: a message every 10 s, every panel opened in turn, then the task page.
  requests.reset();
  const started = Date.now();
  const box = page.getByRole('textbox', { name: 'Message', exact: true });
  const panels = ['Members', 'Audit', 'Tasks', 'Drafts', 'Decisions', 'Releases'];
  for (let i = 0; Date.now() - started < WINDOW_MS - 12_000; i += 1) {
    await box.fill(`measure ${String(i)}`);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.getByRole('tab', { name: panels[i % panels.length] ?? 'Tasks' }).click();
    await page.waitForTimeout(8_000);
  }
  await page.goto(`/tasks/${task.id}`);
  await page.waitForTimeout(Math.max(0, WINDOW_MS - (Date.now() - started)));
  const elapsedMin = (Date.now() - started) / 60_000;
  const active = Math.round(requests.total() / elapsedMin);
  console.log(`ACTIVE ${active}/min\n${requests.top()}`);

  expect(idle, 'idle requests per minute').toBeLessThanOrEqual(IDLE_BUDGET);
  expect(active, 'active requests per minute').toBeLessThanOrEqual(ACTIVE_BUDGET);
});
