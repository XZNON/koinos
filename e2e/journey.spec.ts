import { execSync } from 'node:child_process';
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
let qa = '';

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ baseURL: webUrl });
});
test.afterAll(async () => {
  await page.close();
});

// Every full page load costs about a dozen requests plus the polling that follows, and one person (with the
// personas they act as) is limited to 300 a minute: the script paces itself like a person would, at most
// LOADS_PER_MINUTE full page loads in any minute (a persona switch refetches too, so it counts as one).
const LOADS_PER_MINUTE = 10;
const loads: number[] = [];
const pace = async (): Promise<void> => {
  const now = Date.now();
  while (loads.length > 0 && now - (loads[0] ?? 0) > 60_000) loads.shift();
  if (loads.length >= LOADS_PER_MINUTE) {
    await page.waitForTimeout(60_000 - (now - (loads[0] ?? now)) + 250);
    return pace();
  }
  loads.push(Date.now());
};
const go = async (url: string): Promise<void> => {
  await pace();
  await page.goto(url);
  await page.waitForTimeout(2000);
};

/**
 * A task that does not finish (for example "Recovering") leaves its evidence in the test output: the task
 * with its attempts as the API returns them, and the worker log tail when KOINOS_JOURNEY_COMPOSE names
 * the compose command (the CI stack job and the local runs set it). Never prints env values.
 */
const dumpEvidence = async (taskId: string): Promise<void> => {
  const task = await page.request.get(`/api/v1/tasks/${taskId}`);
  console.log(`EVIDENCE task ${taskId}: ${(await task.text()).slice(0, 4000)}`);
  const compose = process.env.KOINOS_JOURNEY_COMPOSE;
  if (compose) {
    try {
      console.log(
        'EVIDENCE worker log tail:\n' +
          execSync(`${compose} logs --no-color --tail 120 worker`, { encoding: 'utf8' }),
      );
    } catch {
      console.log('EVIDENCE worker log tail: unavailable');
    }
  }
};

const roomId = async (name: string): Promise<string> => {
  await go('/home');
  const href = await page.getByRole('link', { name, exact: true }).first().getAttribute('href');
  return /\/rooms\/([0-9a-f-]{36})/.exec(href ?? '')?.[1] ?? '';
};

const asPersona = async (label: string): Promise<void> => {
  await page.getByTestId('persona-switcher').selectOption({ label });
  await expect(page.getByTestId('persona-switcher').locator('option:checked')).toHaveText(label);
  // The amber bar comes from the server's session: the switch has taken effect before the next page load.
  if (label === ME) await expect(page.getByTestId('amber-bar')).toHaveCount(0);
  else await expect(page.getByTestId('amber-bar')).toBeVisible();
  // Pace the script: a switch refetches every screen, and one person is limited to 300 requests a minute.
  await pace();
  await page.waitForTimeout(1000);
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
  await go(link);
  await page.getByLabel('Email').fill(`asha-${run}@example.test`);
  await page.getByLabel(/Password/).fill(PASSWORD);
  await page.getByRole('button', { name: /link/i }).click();
  await expect(page).toHaveURL(/\/home$/);

  await go('/admin?tab=demo');
  await page.getByLabel('Jira issue key').fill('CKO-1');
  await page.getByRole('button', { name: 'Review setup' }).click();
  await page.getByRole('button', { name: 'Set up demo' }).click();
  await expect(page.getByTestId('demo-badge')).toBeVisible({ timeout: 30_000 });
});

test('1 Home: Demo badge and persona switcher', async () => {
  await go('/home');
  await expect(page.getByTestId('demo-badge')).toHaveText('Demo workspace');
  await expect(page.getByTestId('persona-switcher').locator('option')).toHaveText([
    `You (Asha ${run}, as Asha)`,
    'Ben · Simulated',
    'Casey · Simulated',
  ]);
  frontend = await roomId('Frontend');
  qa = await roomId('QA');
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
  await go(`/rooms/${frontend}?panel=tasks`);
  const panel = page.getByRole('complementary', { name: 'Tasks' });
  await panel.getByLabel('Title').fill(title);
  await panel.getByLabel('Brief').fill('Do the task');
  await panel.getByLabel('Expected result').fill('A finding');
  await panel.getByLabel('Kind').selectOption(kind);
  const who = panel.getByLabel('Assignee');
  const value = await who
    .locator('option')
    .filter({ hasText: assignee })
    .first()
    .getAttribute('value');
  await who.selectOption(value ?? '');
  await panel.getByRole('button', { name: 'Create task' }).click();
  await panel.getByRole('link', { name: title }).click();
  await expect(page.getByTestId('task-status')).toBeVisible();
  return /\/tasks\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';
};

test('2 tasks: CKO-1 on a task, an unsuitable agent leaves it queued for the lead, then the same task is assigned to the Frontend agent', async () => {
  // The QA agent accepts only verify tasks, so a work task assigned to it is unsuitable (V1-22).
  const workTask = await newTask(`Wire the form ${run} [fake:j-work]`, 'work', 'QA agent (Agent)');
  expect(workTask).not.toBe('');
  await expect(page.getByTestId('queued-for')).toContainText('Queued for');
  await page.getByLabel('Jira issue key').fill('CKO-1');
  await page.getByRole('button', { name: /Link/ }).first().click();
  await expect(page.getByText('CKO-1').first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Open in Jira/ })).toBeVisible();

  // The same task, reassigned: no new task is made.
  const assign = page.getByRole('form', { name: 'Assign' });
  const frontendAgent = await assign
    .getByLabel('Assignee')
    .locator('option')
    .filter({ hasText: 'Frontend specialist' })
    .first()
    .getAttribute('value');
  await assign.getByLabel('Assignee').selectOption(frontendAgent ?? '');
  await assign.getByRole('button', { name: 'Assign' }).click();
  expect(/\/tasks\/([0-9a-f-]{36})/.exec(page.url())?.[1]).toBe(workTask);
  try {
    await expect(page.getByTestId('task-status')).toContainText('Done', { timeout: 120_000 });
  } catch (err) {
    await dumpEvidence(workTask);
    throw err;
  }
});

test('3 mentions: Asha and then Ben mention the room master; both answers attach', async () => {
  await go(`/rooms/${frontend}`);
  // The chips are short-lived: record every chip label the page shows from here on.
  // The browser code is a string: the e2e project has no DOM types.
  const watchChips = async (): Promise<void> => {
    await page.evaluate(`(() => {
      const seen = new Set();
      window.__chips = seen;
      const scan = () => document.querySelectorAll('[data-testid="reply-chip"]').forEach((c) => seen.add(c.getAttribute('data-state')));
      new MutationObserver(scan).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      scan();
    })()`);
  };
  const chips = async (): Promise<string[]> => page.evaluate<string[]>('[...window.__chips]');
  const attached = async (question: string): Promise<void> => {
    // The answer sits under its own question and nowhere else.
    const item = page.locator('li').filter({ has: page.getByText(question, { exact: true }) });
    await expect(item.getByTestId('answer')).toHaveCount(1, { timeout: 120_000 });
    await expect(item.getByTestId('answer')).toContainText('Answer from the journey model.');
  };
  const q1 = '@Frontend master what is the status of the form?';
  await watchChips();
  await say(q1);
  await attached(q1);
  expect(await chips()).toEqual(expect.arrayContaining(['queued', 'running']));
  await asPersona('Ben · Simulated');
  await go(`/rooms/${frontend}`);
  const q2 = '@Frontend master and what about the mobile layout?';
  await watchChips();
  await say(q2);
  await attached(q2);
  await expect(page.getByTestId('answer')).toHaveCount(2);
  expect(await chips()).toEqual(expect.arrayContaining(['queued', 'running']));
  await asPersona(ME);
});

test('4 ask: the Frontend master asks Backend, Ben releases, Frontend sees it; Why? names the unreadable request', async () => {
  await go(`/rooms/${frontend}`);
  await say(`@Frontend master ask Backend about retries [fake:j-ask=${backend}]`);
  await asPersona('Ben · Simulated');
  await go(`/rooms/${backend}?panel=releases`);
  const row = page.getByTestId('release-row').first();
  await expect(row).toBeVisible({ timeout: 120_000 });
  await row.getByRole('button', { name: 'Release' }).click();
  await expect(page.getByTestId('release-status').first()).toHaveText('Released');
  await asPersona(ME);
  await go(`/rooms/${frontend}`);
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
  const detail = await page.request.get(`/api/v1/rooms/${qa}`);
  const members = (
    (await detail.json()) as {
      members: Array<{ principal: { id: string; displayName: string } }>;
    }
  ).members;
  const qaAgent = members.find((m) => m.principal.displayName === 'QA agent')?.principal.id ?? '';
  expect(qaAgent).not.toBe('');

  buildTask = await newTask(`Build 42 ${run}`, 'work', 'Ben');
  await go(`/rooms/${frontend}`);
  await say(`@Frontend master verify build 42 [fake:j-verify=${qaAgent}:${buildTask}]`);
  await go(`/rooms/${frontend}?panel=tasks`);
  const child = page.getByTestId('task-card').filter({ hasText: 'Verify build 42' });
  await expect(child).toBeVisible({ timeout: 120_000 });
  await child.getByRole('link', { name: 'Verify build 42' }).click();
  await expect(page.getByTestId('task-status')).toContainText('Waiting');

  await asPersona('Ben · Simulated');
  await go(`/tasks/${buildTask}`);
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await page.getByLabel('Summary').fill('Build 42 is deployed');
  await page.getByRole('button', { name: 'Report result' }).click();
  await expect(page.getByTestId('task-status')).toContainText('Done');
  await asPersona(ME);
  await go(`/rooms/${frontend}`);
  await expect(
    page.getByTestId('timeline-event').filter({ hasText: 'The submit button is hidden on mobile' }),
  ).toBeVisible({ timeout: 180_000 });
});

test('6 hold: the agent revises the draft; Ben places an editing hold; the card says Paused by Ben', async () => {
  await go(`/rooms/${frontend}?panel=drafts`);
  await page.getByLabel('Draft title').fill('Status update');
  await page.getByLabel('Draft text').fill('Checkout status.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Status update' })).toBeVisible();
  draftUrl = page.url();
  const artifact = /\/artifacts\/([0-9a-f-]{36})/.exec(draftUrl)?.[1] ?? '';
  await page.getByLabel('Jira issue').fill('CKO-1');
  await page.getByRole('button', { name: 'Propose send' }).click();
  await expect(page.getByTestId('send-card')).toContainText('Proposed');

  await go(`/rooms/${frontend}`);
  await say(`@Frontend master revise the draft [fake:j-draft=${artifact}]`);
  await go(draftUrl);
  await expect(
    page.getByText(
      'Checkout retries failed payment calls at most 3 times, conflicting with the plan.',
    ),
  ).toBeVisible({ timeout: 120_000 });

  await asPersona('Ben · Simulated');
  await go(draftUrl);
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
  await go(`/rooms/${backend}?panel=decisions`);
  await page.getByRole('button', { name: 'Approve' }).first().click();
  await expect(page.getByTestId('decision-head')).toContainText('v2');
  await asPersona(ME);
  await go(draftUrl);
  await expect(page.getByTestId('stale-badge')).toBeVisible();
  await expect(page.getByTestId('hold-row').filter({ hasText: /stale/i })).toBeVisible();
  // The judgment ran through the fake System One (the fallback route): the advisory names the decision.
  await expect(page.getByTestId('advisory-note')).toContainText('May conflict with', {
    timeout: 60_000,
  });
});
