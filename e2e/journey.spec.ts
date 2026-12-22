import { execSync } from 'node:child_process';
import { expect, test, type Page, type Route } from '@playwright/test';
import {
  accountLink,
  commandKey,
  control,
  forgeCall,
  install,
  journeyEnv,
  type Site,
} from './journey/setup.js';

/**
 * The demo journey of 10 section 8, steps 1 to 14, on the production images behind Caddy, with the real
 * OpenCode in the worker container and the fake provider in `MODE=journey` (the scripted model: the
 * test double, never a recorded provider output). Run by the CI `stack` job on every PR and on main;
 * it never skips. Step 14's real 10-minute lease wait runs only when KOINOS_JOURNEY_LEASE_WAIT=1 (CI: pushes to
 * main and manual runs, ruling 4 on #49); without it step 14 stops after the claim.
 * Forge-only steps (12 and 13: confirm and check again) are made through testkit-minted FITs against the fake
 * Jira (ruling 5): the person is Asha's linked Forge account, the same principal as her standalone session.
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
  brief = 'Do the task',
): Promise<string> => {
  await go(`/rooms/${frontend}?panel=tasks`);
  const panel = page.getByRole('complementary', { name: 'Tasks' });
  await panel.getByRole('button', { name: 'New task' }).click();
  await panel.getByLabel('Title').fill(title);
  await panel.getByLabel('Brief').fill(brief);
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
  const workTask = await newTask(
    `Wire the form ${run}`,
    'work',
    'QA agent (Agent)',
    'Do the task [fake:j-work]',
  );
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

test('3b composer keys: Enter posts exactly once, Shift+Enter adds a line and does not post', async () => {
  await go(`/rooms/${frontend}`);
  const box = page.getByRole('textbox', { name: 'Message', exact: true });
  const first = 'enter-key line one';
  await box.fill(first);
  await box.press('Shift+Enter');
  await expect(box).toHaveValue(`${first}\n`);
  await expect(page.getByTestId('message').filter({ hasText: first })).toHaveCount(0);
  await box.pressSequentially('line two');
  await box.press('Enter');
  const posted = page.getByTestId('message').filter({ hasText: 'enter-key line one' });
  await expect(posted).toHaveCount(1);
  await expect(posted).toContainText('line two');
  await expect(box).toHaveValue('');
  // Enter on an empty box posts nothing and inserts no newline.
  await box.press('Enter');
  await expect(box).toHaveValue('');
  await expect(page.getByTestId('message').filter({ hasText: 'enter-key line one' })).toHaveCount(
    1,
  );
});

test('3c a room with more messages than fit opens on the newest one', async () => {
  await go(`/rooms/${frontend}`);
  for (const n of [1, 2, 3, 4, 5, 6]) {
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill(`scroll filler ${n}`);
    await page.getByRole('textbox', { name: 'Message', exact: true }).press('Enter');
    await expect(page.getByText(`scroll filler ${n}`, { exact: true })).toBeVisible();
  }
  await page.setViewportSize({ width: 1280, height: 420 });
  try {
    await go(`/rooms/${frontend}`);
    await expect(page.getByText('scroll filler 6', { exact: true })).toBeInViewport();
    await expect(page.getByText('scroll filler 1', { exact: true })).not.toBeInViewport();
  } finally {
    await page.setViewportSize({ width: 1280, height: 720 });
  }
});

test('3d composer queue: text typed while a message is sending is kept; both post once, in order', async () => {
  await go(`/rooms/${frontend}`);
  const slow = async (route: Route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    return route.fallback();
  };
  const messagePost = /\/rooms\/[^/]+\/messages$/;
  await page.route(messagePost, slow);
  try {
    const box = page.getByRole('textbox', { name: 'Message', exact: true });
    await box.fill('queue first');
    await box.press('Enter');
    await expect(box).toHaveValue('');
    await expect(page.getByText('Sending…', { exact: true })).toBeVisible();
    await box.fill('queue second');
    await box.press('Enter');
    await expect(box).toHaveValue('');
    await box.pressSequentially('typed meanwhile');
    await expect(page.getByTestId('message').filter({ hasText: 'queue second' })).toHaveCount(1);
    await expect(box).toHaveValue('typed meanwhile');
  } finally {
    await page.unroute(messagePost, slow);
  }
  const texts = await page.getByTestId('message').allTextContents();
  const at = (needle: string) => texts.findIndex((t) => t.includes(needle));
  expect(at('queue first')).toBeGreaterThanOrEqual(0);
  expect(at('queue first')).toBeLessThan(at('queue second'));
  expect(texts.filter((t) => t.includes('queue first'))).toHaveLength(1);
  expect(texts.filter((t) => t.includes('queue second'))).toHaveLength(1);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('');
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
let artifactId = '';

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
  const activity = page.getByRole('button', { name: /^Activity/ });
  await expect(activity).toBeVisible({ timeout: 180_000 });
  if ((await activity.getAttribute('aria-expanded')) !== 'true') await activity.click();
  await expect(
    page.getByTestId('timeline-event').filter({ hasText: 'The submit button is hidden on mobile' }),
  ).toBeVisible({ timeout: 180_000 });
});

test('6 hold: the agent revises the draft; Ben places an editing hold; the card says Paused by Ben', async () => {
  await go(`/rooms/${frontend}?panel=drafts`);
  await page.getByRole('button', { name: 'New draft' }).click();
  await page.getByLabel('Draft title').fill('Status update');
  await page.getByLabel('Draft text').fill('Checkout status.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Status update' })).toBeVisible();
  draftUrl = page.url();
  const artifact = /\/artifacts\/([0-9a-f-]{36})/.exec(draftUrl)?.[1] ?? '';
  artifactId = artifact;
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

/** The actions of the draft, as Asha's Forge account sees them (the FIT path of steps 12 and 13). */
type ActionRow = { id: string; state: string; approval: { id: string } | null };
const actionsOf = async (): Promise<ActionRow[]> => {
  const res = await forgeCall(webUrl, forgeUrl, site, ASHA, 'GET', `/artifacts/${artifactId}`);
  expect(res.status).toBe(200);
  return (res.body as { actions: ActionRow[] }).actions;
};
type JiraComment = {
  authorAccountId: string;
  properties: Record<string, { actionId?: string } | undefined>;
};
const jiraComments = async (): Promise<JiraComment[]> => {
  const res = await fetch(`${forgeUrl}/control/comments/CKO-1`);
  // Only this run's person: a reused stack keeps earlier runs' comments.
  return ((await res.json()) as JiraComment[]).filter((c) => c.authorAccountId === ASHA);
};
/** Confirm through Forge: a FIT for Asha's account and her Jira token (DN-4, DN-11). */
const confirmViaForge = async (action: ActionRow): Promise<void> => {
  const res = await forgeCall(
    webUrl,
    forgeUrl,
    site,
    ASHA,
    'POST',
    `/actions/${action.id}/confirm`,
    {
      commandKey: commandKey(),
      approvalId: action.approval?.id,
    },
  );
  expect(res.status).toBe(200);
};
const CASEY = 'Casey · Simulated';
const BEN = 'Ben · Simulated';

/** Picks a person by name in the offer dialog and returns nothing; the dialog is already open. */
const chooseCasey = async (): Promise<void> => {
  const offer = page.getByRole('dialog', { name: 'Offer control' });
  const casey = await offer
    .getByLabel('To')
    .locator('option')
    .filter({ hasText: 'Casey' })
    .first()
    .getAttribute('value');
  await offer.getByLabel('To').selectOption(casey ?? '');
};

test('8 control: Asha lends control to Casey, who steers the agent to a revision on v2; the stale hold clears; Casey returns', async () => {
  await go(`/rooms/${frontend}`);
  await page.getByRole('button', { name: 'Offer control…' }).click();
  await chooseCasey();
  await page
    .getByRole('dialog', { name: 'Offer control' })
    .getByRole('button', { name: 'Offer control', exact: true })
    .click();
  await expect(page.getByTestId('control-bar-text')).toContainText('Offered to Casey');

  await asPersona(CASEY);
  await go('/home');
  await page.getByRole('link', { name: /Control lease/ }).click();
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByTestId('handoff-state')).toHaveText('Active');
  await go(`/rooms/${frontend}`);
  await expect(page.getByTestId('control-bar-text')).toContainText('You have control until');
  await say(`@Frontend master revise the draft again [fake:j-redraft=${artifactId}:2]`);
  await go(draftUrl);
  await expect(
    page.getByText(
      'Checkout retries failed payment calls at most 5 times, as the approved plan says.',
    ),
  ).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId('stale-badge')).toHaveCount(0);
  await expect(page.getByTestId('hold-row').filter({ hasText: /stale/i })).toHaveCount(0);

  await go(`/rooms/${frontend}`);
  await page.getByRole('button', { name: 'Return' }).click();
  await asPersona(ME);
  await go(`/rooms/${frontend}`);
  await expect(page.getByTestId('control-bar-text')).toHaveText('You lead');
});

test('9 attempts: Stop is confirmed, Restart carries the checkpoint, the stopped attempt keeps a late result as evidence only', async () => {
  const task = await newTask(
    `Verify login ${run}`,
    'verify',
    'QA agent (Agent)',
    'Check the login form [fake:j-hang]',
  );
  expect(task).not.toBe('');
  const attempt1 = page.getByTestId('attempt-row').filter({ hasText: 'Attempt 1' });
  try {
    await expect(attempt1.getByTestId('attempt-state')).toHaveText('Running', { timeout: 120_000 });
    await expect(attempt1.getByText('Next: verify the form')).toBeVisible({ timeout: 120_000 });
  } catch (err) {
    await dumpEvidence(task);
    throw err;
  }
  await attempt1.getByRole('button', { name: 'Stop' }).click();
  await expect(attempt1.getByTestId('attempt-state')).toHaveText('Stopped (confirmed)', {
    timeout: 90_000,
  });
  await expect(attempt1.getByTestId('late-result').locator('summary')).toHaveText(
    'Late result from attempt 1 · evidence only',
  );
  const banner = page.getByTestId('recovering-banner');
  await expect(banner).toContainText('Attempt 1 stopped · waiting for a restart');
  await banner
    .getByLabel('Direction for the next attempt (optional)')
    .fill('[fake:j-qa] go on from the checkpoint');
  await banner.getByRole('button', { name: 'Restart', exact: true }).click();
  const attempt2 = page.getByTestId('attempt-row').filter({ hasText: 'Attempt 2' });
  await expect(attempt2).toContainText('Restarted by a person after attempt 1 stopped', {
    timeout: 120_000,
  });
  await expect(attempt2.getByText('Next: verify the form')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Result' })).toContainText(
    'The submit button is hidden on mobile.',
    { timeout: 120_000 },
  );
  // The late result stays evidence of attempt 1; it is not the task's result.
  await expect(attempt1.getByTestId('late-result')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Result' })).not.toContainText('still checking');
});

test('10 holds: Casey clears the editing hold as backup with a reason; Ben grants the clearance', async () => {
  await asPersona(CASEY);
  await go(draftUrl);
  const editing = page.getByTestId('hold-row').filter({ hasText: 'Paused by Ben' });
  await editing.getByRole('button', { name: 'Clear as backup…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Clear as backup…' });
  await expect(dialog.getByRole('button', { name: 'Submit' })).toBeDisabled();
  await dialog.getByLabel('Reason').fill('Ben is out today; I reviewed the text');
  await dialog.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByTestId('hold-row').filter({ hasText: 'Paused by Ben' })).toHaveCount(0);

  await asPersona(BEN);
  await go(draftUrl);
  const clearance = page.getByTestId('hold-row').filter({ hasText: 'Guest clearance needed' });
  await clearance.getByRole('button', { name: 'Grant clearance' }).click();
  await expect(page.getByTestId('hold-row')).toHaveCount(0);
  await asPersona(ME);
});

test('11 transfer: Asha approves, hands the room to Casey, and the approval is retired', async () => {
  await go(draftUrl);
  const card = page.getByTestId('send-card');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card).toContainText('Approved by');

  await go(`/rooms/${frontend}`);
  await page.getByRole('button', { name: 'Offer control…' }).click();
  await page.getByLabel(/Hand over leadership/).check();
  await chooseCasey();
  await page.getByRole('button', { name: 'Offer transfer' }).click();
  await asPersona(CASEY);
  await go('/home');
  await page.getByRole('link', { name: /Transfer/ }).click();
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByTestId('handoff-state')).toHaveText('Accepted');
  await asPersona(ME);
  await go(draftUrl);
  await expect(page.getByTestId('send-card')).toContainText(
    'Approval retired · transfer · needs fresh approval',
  );
});

test('12 confirm: Asha approves again and confirms through Forge; Jira holds one comment by her with the koinos.action property', async () => {
  await go(draftUrl);
  const card = page.getByTestId('send-card');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card).toContainText('Approved by');
  // The standalone UI cannot confirm (DN-4); the Forge confirm is a FIT call with Asha's Jira token.
  await expect(card.getByRole('button', { name: 'Confirm in Jira' })).toBeVisible();
  const [action] = (await actionsOf()).filter((a) => a.state === 'proposed');
  expect(action?.approval?.id).toBeTruthy();
  await confirmViaForge(action!);
  await go(draftUrl);
  await expect(page.getByTestId('send-status')).toContainText('Posted to CKO-1', {
    timeout: 60_000,
  });
  const comments = await jiraComments();
  expect(comments).toHaveLength(1);
  expect(comments[0]?.authorAccountId).toBe(ASHA);
  expect(comments[0]?.properties['koinos.action']?.actionId).toBe(action!.id);
});

/** Casey (persona) offers the room's leadership to Asha, who accepts it as herself. */
const transferBackToAsha = async (): Promise<void> => {
  await asPersona(CASEY);
  await go(`/rooms/${frontend}`);
  await page.getByRole('button', { name: 'Offer control…' }).click();
  await page.getByLabel(/Hand over leadership/).check();
  const back = page.getByRole('dialog', { name: 'Offer control' });
  const asha = await back
    .getByLabel('To')
    .locator('option')
    .filter({ hasText: `Asha ${run}` })
    .first()
    .getAttribute('value');
  await back.getByLabel('To').selectOption(asha ?? '');
  await page.getByRole('button', { name: 'Offer transfer' }).click();
  await asPersona(ME);
  await go('/home');
  await page.getByRole('link', { name: /Transfer/ }).click();
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByTestId('handoff-state')).toHaveText('Accepted');
};

test('13 unknown outcome: the dropped Jira reply shows the P0 bar; Check again resolves it; Jira still holds one comment per send', async () => {
  await go('/admin?tab=demo');
  await page.getByRole('button', { name: 'Drop the next Jira reply' }).click();
  await expect(page.getByRole('button', { name: 'Armed' })).toBeVisible();

  // 10 section 8 step 13: Casey has led Frontend since step 11, so the session goes back to Asha, who writes the draft.
  await transferBackToAsha();
  await go(`/rooms/${frontend}?panel=drafts`);
  await page.getByRole('button', { name: 'New draft' }).click();
  await page.getByLabel('Draft title').fill('Second update');
  await page.getByLabel('Draft text').fill('Checkout retries are now at most 5.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Second update' })).toBeVisible();
  artifactId = /\/artifacts\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';
  const second = page.url();
  await page.getByLabel('Jira issue').fill('CKO-1');
  await page.getByRole('button', { name: 'Propose send' }).click();
  await expect(page.getByTestId('send-card')).toContainText('Proposed');
  const card = page.getByTestId('send-card');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card).toContainText('Approved by');
  const [action] = (await actionsOf()).filter((a) => a.state === 'proposed');
  await confirmViaForge(action!);

  await go('/home');
  const bar = page.getByTestId('p0-bar');
  await expect(bar).toContainText('could not confirm', { timeout: 30_000 });
  await expect(bar).toContainText('Nothing will be sent again automatically');
  await expect(bar.getByText('Check in Jira')).toBeVisible();
  // The comment was made before the reply was dropped: Jira holds it once, and nothing is resent.
  expect(await jiraComments()).toHaveLength(2);

  const checked = await forgeCall(
    webUrl,
    forgeUrl,
    site,
    ASHA,
    'POST',
    `/actions/${action!.id}/check-again`,
    { commandKey: commandKey() },
  );
  // 06: Check again answers 202, and the synchronous reconcile has already resolved the send (not the later job).
  expect(checked.status).toBe(202);
  expect((checked.body as { state?: string }).state).toBe('posted');
  await expect(page.getByTestId('p0-bar')).toContainText('Resolved', { timeout: 30_000 });
  await go(second);
  await expect(page.getByTestId('send-status')).toContainText('Posted to CKO-1');
  const comments = await jiraComments();
  expect(comments).toHaveLength(2);
  expect(
    comments.filter((c) => c.properties['koinos.action']?.actionId === action!.id),
  ).toHaveLength(1);
});

const leaseWait = process.env.KOINOS_JOURNEY_LEASE_WAIT === '1';
let patTask = '';
let leaseEnds = 0;

test('14 own agent: a personal access token claims a task under a lease', async () => {
  await go('/settings');
  await page.getByLabel('Token name').fill('laptop');
  await page.getByLabel('Agent name').fill('Claude Code');
  await page.getByRole('button', { name: 'Create token' }).click();
  await expect(page.getByText('It is shown only once.')).toBeVisible();
  const patToken = ((await page.locator('code').first().textContent()) ?? '').trim();
  expect(patToken).toMatch(/^kp_/);
  await page.getByRole('button', { name: 'I have copied it' }).click();

  // Asha leads Frontend again since step 13, so the task she creates is hers to hand to the token (D23).
  await go(`/rooms/${frontend}?panel=tasks`);
  const panel = page.getByRole('complementary', { name: 'Tasks' });
  const title = `Fix the footer ${run}`;
  await panel.getByRole('button', { name: 'New task' }).click();
  await panel.getByLabel('Title').fill(title);
  await panel.getByLabel('Brief').fill('The footer overlaps the cookie banner [fake:j-work]');
  await panel.getByLabel('Expected result').fill('A fixed footer');
  await panel.getByRole('button', { name: 'Create task' }).click();
  await panel.getByRole('link', { name: title }).click();
  await expect(page.getByTestId('task-status')).toContainText('Unassigned');
  patTask = /\/tasks\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';
  expect(patTask).not.toBe('');

  const res = await fetch(`${webUrl}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${patToken}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'claim_task', arguments: { command_key: commandKey(), task_id: patTask } },
    }),
  });
  expect(res.status).toBe(200);
  const claimText = await res.text();
  const claimed = JSON.parse(claimText) as {
    result?: { structuredContent?: { attempt_no?: number; lease_expires_at?: string } };
  };
  expect(claimed.result?.structuredContent?.attempt_no, claimText.slice(0, 600)).toBe(1);
  leaseEnds =
    Date.parse(claimed.result?.structuredContent?.lease_expires_at ?? '') || Date.now() + 600_000;
  await page.reload();
  await expect(page.getByTestId('attempt-row').first()).toContainText(
    `Claimed by Claude Code for Asha ${run}`,
  );
  await expect(page.getByTestId('attempt-row').first()).toContainText('lease ends in');
});

// The real wait of ruling 4: no knob in production code (DN-7, #46 ruling 13). Only on main pushes and manual runs.
if (leaseWait) {
  test('14 lease: when the lease lapses the page says so and the task can go to another agent', async () => {
    test.setTimeout(1_200_000);
    await page.waitForTimeout(Math.max(0, leaseEnds - Date.now()) + 15_000);
    await go(`/tasks/${patTask}`);
    await expect(page.getByTestId('attempt-row').first()).toContainText('Lease expired', {
      timeout: 300_000,
    });
    const assign = page.getByRole('form', { name: 'Assign' });
    const agent = await assign
      .getByLabel('Assignee')
      .locator('option')
      .filter({ hasText: 'Frontend specialist' })
      .first()
      .getAttribute('value');
    await assign.getByLabel('Assignee').selectOption(agent ?? '');
    await assign.getByRole('button', { name: 'Assign' }).click();
    await expect(page.getByTestId('task-status')).toContainText('Done', { timeout: 150_000 });
  });
}
