import { expect, test, type Page } from '@playwright/test';
import { accountLink, control, install, journeyEnv, type Site } from './journey/setup.js';

/**
 * The demo journey of 10 section 8, steps 1 to 7, on the production images behind Caddy, with the real
 * OpenCode in the worker container and the fake provider in `MODE=journey` (the scripted model: the
 * test double, never a recorded provider output). Run by the CI `stack` job on every PR and on main;
 * it never skips. Steps 8 to 14 are S14c.
 *
 * What is seeded, and nothing else:
 *   - the fake Forge's Jira: the issue CKO-1 and the display name of Asha's Forge account;
 *   - one Forge installation through the real `installed` lifecycle call (a minted FIT);
 *   - Asha's Forge FIT call that creates her principal (the first opener is admin, DN-10);
 *   - the Codegeist demo House from `config/demo/checkout.yaml` through Admin -> demo (the real
 *     `POST /demo/setup`, demo mode being allowed by env).
 * Everything else (accounts, tasks, messages, releases, holds, approvals) is made through the UI.
 * Scripted agent behaviour comes from markers typed into messages and task text, never from the seed.
 * Forge-only surfaces (the real Forge UI, `invokeRemote`, real FIT claims) are on the live checklist.
 */
const { webUrl, forgeUrl } = journeyEnv();
const run = Date.now().toString(36);
const ASHA = `acct-asha-${run}`;
const site: Site = {
  installationId: `inst-${run}`,
  cloudId: `cloud-${run}`,
  siteUrl: `https://journey-${run}.atlassian.net`,
};
const ME = `You (Asha ${run}, as Asha)`;
const PASSWORD = 'journey-password-123';

test.describe.configure({ mode: 'serial' });

let page: Page;
let frontend = '';
let backend = '';

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ baseURL: webUrl });
});
test.afterAll(async () => {
  await page.close();
});

const roomId = async (name: string): Promise<string> => {
  await page.goto('/home');
  const href = await page.getByRole('link', { name, exact: true }).first().getAttribute('href');
  return /\/rooms\/([0-9a-f-]{36})/.exec(href ?? '')?.[1] ?? '';
};

const asPersona = async (label: string): Promise<void> => {
  await page.getByTestId('persona-switcher').selectOption({ label });
  await expect(page.getByTestId('persona-switcher').locator('option:checked')).toHaveText(label);
};

const say = async (text: string): Promise<void> => {
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText(text, { exact: true })).toBeVisible();
};

test('0 setup: install, Asha links a standalone account, demo setup on CKO-1', async () => {
  await control(forgeUrl, 'issue', {
    key: 'CKO-1',
    summary: 'Checkout form fails on mobile',
    status: 'To Do',
    statusCategory: 'new',
  });
  await control(forgeUrl, 'myself', { token: `user-token-${ASHA}`, name: `Asha ${run}` });
  await install(webUrl, forgeUrl, site);
  const link = await accountLink(webUrl, forgeUrl, site, ASHA);
  await page.goto(link);
  await page.getByLabel('Email').fill(`asha-${run}@example.test`);
  await page.getByLabel(/Password/).fill(PASSWORD);
  await page.getByRole('button', { name: /link/i }).click();
  await expect(page).toHaveURL(/\/home$/);

  await page.goto('/admin?tab=demo');
  await page.getByLabel('Jira issue key').fill('CKO-1');
  await page.getByRole('button', { name: 'Review setup' }).click();
  await page.getByRole('button', { name: 'Set up demo' }).click();
  await expect(page.getByTestId('demo-badge')).toBeVisible({ timeout: 30_000 });
});

test('1 Home: Demo badge and persona switcher', async () => {
  await page.goto('/home');
  await expect(page.getByTestId('demo-badge')).toHaveText('Demo workspace');
  await expect(page.getByTestId('persona-switcher').locator('option')).toHaveText([
    `You (Asha ${run}, as Asha)`,
    'Ben · Simulated',
    'Casey · Simulated',
  ]);
  frontend = await roomId('Frontend');
  // Backend is private: its id is visible to Ben, its lead.
  await asPersona('Ben · Simulated');
  backend = await roomId('Backend');
  await asPersona(ME);
  expect(frontend).not.toBe('');
  expect(backend).not.toBe('');
});

const newTask = async (
  title: string,
  kind: 'work' | 'verify',
  assignee: string,
): Promise<string> => {
  await page.goto(`/rooms/${frontend}?panel=tasks`);
  const panel = page.getByRole('complementary', { name: 'Tasks' });
  await panel.getByLabel('Title').fill(title);
  await panel.getByLabel('Brief').fill('Do the task');
  await panel.getByLabel('Expected result').fill('A finding');
  await panel.getByLabel('Kind').selectOption(kind);
  await panel.getByLabel('Assignee').selectOption({ label: assignee });
  await panel.getByRole('button', { name: 'Create task' }).click();
  await panel.getByRole('link', { name: title }).click();
  await expect(page.getByTestId('task-status')).toBeVisible();
  return /\/tasks\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';
};

test('2 tasks: CKO-1 on a task, an unsuitable agent leaves it queued for the lead, then the Frontend agent takes work', async () => {
  const unsuitable = await newTask(
    `Verify checkout ${run}`,
    'verify',
    'Frontend specialist (Agent)',
  );
  expect(unsuitable).not.toBe('');
  await expect(page.getByTestId('queued-for')).toContainText('Queued for');
  await page.getByLabel('Jira issue key').fill('CKO-1');
  await page.getByRole('button', { name: /Link/ }).first().click();
  await expect(page.getByText('CKO-1').first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Open in Jira/ })).toBeVisible();

  await newTask(`Wire the form ${run} [fake:j-work]`, 'work', 'Frontend specialist (Agent)');
  await expect(page.getByTestId('task-status')).toContainText('Done', { timeout: 120_000 });
});

test('3 mentions: Asha and then Ben mention the room master; both answers attach', async () => {
  await page.goto(`/rooms/${frontend}`);
  await say('@Frontend master what is the status of the form?');
  await expect(page.getByText('Answer from the journey model.')).toHaveCount(1, {
    timeout: 120_000,
  });
  await asPersona('Ben · Simulated');
  await say('@Frontend master and what about the mobile layout?');
  await expect(page.getByText('Answer from the journey model.')).toHaveCount(2, {
    timeout: 120_000,
  });
  await asPersona(ME);
});

test('4 ask: the Frontend master asks Backend, Ben releases, Frontend sees it; Why? names the unreadable request', async () => {
  // Asha holds a full House grant, which cannot be limited to "ask only": the admin (Asha) first makes
  // her own grant explicit, then Backend's lead (Ben) gives her ask-only access to Backend (INV-04).
  await page.goto('/admin?tab=houses');
  await page.getByTestId('admin-house').getByRole('link', { name: 'Checkout' }).click();
  await page.getByLabel('Person').selectOption({ label: `Asha ${run}` });
  await page.getByLabel('Level').selectOption('explicit');
  await page.getByLabel('House admin').check();
  await page.getByRole('button', { name: 'Set grant' }).click();
  await expect(
    page.getByTestId('grant-row').filter({ hasText: `Asha ${run} · Explicit` }),
  ).toBeVisible();
  await asPersona('Ben · Simulated');
  await page.goto(`/rooms/${backend}?panel=members`);
  await page.getByLabel('Add member').selectOption({ label: `Asha ${run}` });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel(`Access for Asha ${run}`).selectOption('ask_only');
  await expect(page.getByLabel(`Access for Asha ${run}`)).toHaveValue('ask_only');
  await asPersona(ME);
  await page.goto(`/rooms/${frontend}`);
  await say(`@Frontend master ask Backend about retries [fake:j-ask=${backend}]`);
  await asPersona('Ben · Simulated');
  await page.goto(`/rooms/${backend}?panel=releases`);
  const row = page.getByTestId('release-row').first();
  await expect(row).toBeVisible({ timeout: 120_000 });
  await row.getByRole('button', { name: 'Release' }).click();
  await expect(page.getByTestId('release-status').first()).toHaveText('Released');
  await asPersona(ME);
  await page.goto(`/rooms/${frontend}`);
  await expect(page.getByTestId('release-label').first()).toContainText('Released from Backend');
  await page.getByText('Why?', { exact: true }).last().click();
  await expect(page.getByRole('region', { name: 'Why this answer' })).toContainText(
    '1 request could not be read here',
  );
});

let buildTask = '';
let draftUrl = '';

test('5 dependency: the verify child waits for Build 42; Ben completes it; the QA finding shows in Frontend', async () => {
  // The QA agent's id comes from the QA room's member list (the model never invents ids).
  const qa = await roomId('QA');
  const detail = await page.request.get(`/api/v1/rooms/${qa}`);
  const members = (
    (await detail.json()) as {
      members: Array<{ principal: { id: string; displayName: string } }>;
    }
  ).members;
  const qaAgent = members.find((m) => m.principal.displayName === 'QA agent')?.principal.id ?? '';
  expect(qaAgent).not.toBe('');

  buildTask = await newTask(`Build 42 ${run}`, 'work', 'Ben');
  await page.goto(`/rooms/${frontend}`);
  await say(`@Frontend master verify build 42 [fake:j-verify=${qaAgent}:${buildTask}]`);
  await page.goto(`/rooms/${frontend}?panel=tasks`);
  const child = page.getByTestId('task-card').filter({ hasText: 'Verify build 42' });
  await expect(child).toBeVisible({ timeout: 120_000 });
  await child.getByRole('link', { name: 'Verify build 42' }).click();
  await expect(page.getByTestId('task-status')).toContainText('Waiting');

  await asPersona('Ben · Simulated');
  await page.goto(`/tasks/${buildTask}`);
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await page.getByLabel('Summary').fill('Build 42 is deployed');
  await page.getByRole('button', { name: 'Report result' }).click();
  await expect(page.getByTestId('task-status')).toContainText('Done');
  await asPersona(ME);
  await page.goto(`/rooms/${frontend}`);
  await expect(
    page.getByTestId('timeline-event').filter({ hasText: 'The submit button is hidden on mobile' }),
  ).toBeVisible({ timeout: 180_000 });
});

test('6 hold: the agent revises the draft; Ben places an editing hold; the card says Paused by Ben', async () => {
  await page.goto(`/rooms/${frontend}?panel=drafts`);
  await page.getByLabel('Draft title').fill('Status update');
  await page.getByLabel('Draft text').fill('Checkout status.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Status update' })).toBeVisible();
  draftUrl = page.url();
  const artifact = /\/artifacts\/([0-9a-f-]{36})/.exec(draftUrl)?.[1] ?? '';
  await page.getByLabel('Jira issue').fill('CKO-1');
  await page.getByRole('button', { name: 'Propose send' }).click();
  await expect(page.getByTestId('send-card')).toContainText('Proposed');

  await page.goto(`/rooms/${frontend}`);
  await say(`@Frontend master revise the draft [fake:j-draft=${artifact}]`);
  await page.goto(draftUrl);
  await expect(
    page.getByText('Checkout retries failed payment calls at most 3 times.'),
  ).toBeVisible({ timeout: 120_000 });

  await asPersona('Ben · Simulated');
  await page.goto(draftUrl);
  await page.getByRole('button', { name: 'Place hold' }).click();
  const dialog = page.getByRole('dialog', { name: 'Place hold' });
  await dialog.getByLabel('Reason').fill('editing');
  await dialog.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByTestId('hold-row').filter({ hasText: 'Paused by Ben' })).toContainText(
    'editing',
  );
  await asPersona(ME);
});

test('7 decision: Ben approves the retry rule v2; the draft is Stale with a stale hold', async () => {
  await asPersona('Ben · Simulated');
  await page.goto(`/rooms/${backend}?panel=decisions`);
  await page.getByRole('button', { name: 'Approve' }).first().click();
  await expect(page.getByTestId('decision-head')).toContainText('v2');
  await asPersona(ME);
  await page.goto(draftUrl);
  await expect(page.getByTestId('stale-badge')).toBeVisible();
  await expect(page.getByTestId('hold-row').filter({ hasText: /stale/i })).toBeVisible();
});
