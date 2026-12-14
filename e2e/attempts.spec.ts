import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

// Browser acceptance of attempts (S7d): a scripted agent hangs on a verify task, a person stops it, the stop is
// confirmed, the person restarts with a direction, attempt 2 reports and the task is Done. Needs the whole
// compose stack with the scripted provider (MODE=script on fakeprovider, see ops/compose.fake-provider.yaml
// and docs), KOINOS_E2E_URL, a fresh `koinos invite-admin` link and a psql target to add the agent:
//   KOINOS_E2E_ATTEMPTS_INVITE_URL, KOINOS_E2E_PG_CONTAINER, KOINOS_E2E_PG_DB
// Skipped when they are unset.
const pgContainer = process.env.KOINOS_E2E_PG_CONTAINER ?? '';
const pgDb = process.env.KOINOS_E2E_PG_DB ?? '';
const inviteUrl = process.env.KOINOS_E2E_ATTEMPTS_INVITE_URL ?? '';
test.skip(!inviteUrl || !pgContainer || !pgDb, 'the attempts e2e inputs are not set');

const run = Date.now().toString(36);
const password = 'e2e-password-123';

/** Adds a specialist agent to a room by name; `accepts` is the task kinds its definition takes. */
function addAgent(roomName: string, agentName: string, accepts: string) {
  const sql = `WITH r AS (SELECT id, workspace_id, lead_principal_id FROM room WHERE name = '${roomName}'),
p AS (INSERT INTO principal (workspace_id, kind, display_name) SELECT workspace_id, 'agent', '${agentName}' FROM r RETURNING id, workspace_id),
d AS (INSERT INTO agent_definition (workspace_id, principal_id, version, kind, template_key, scope, room_id, accepts, model_route, tool_grant, system_prompt)
  SELECT p.workspace_id, p.id, 1, 'specialist', 'worker', 'room', r.id, ARRAY['${accepts}'], 'turns.default', ARRAY['get','reply','report','checkpoint','request_input'], 'You are a specialist.' FROM p, r)
INSERT INTO room_member (workspace_id, room_id, principal_id, access, added_by)
  SELECT r.workspace_id, r.id, p.id, 'direct', r.lead_principal_id FROM r, p;`;
  execFileSync('docker', [
    'exec',
    '-i',
    pgContainer,
    'psql',
    '-U',
    'postgres',
    '-d',
    pgDb,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    sql,
  ]);
}

/** Gives a room (created in the UI, which makes none) a room master that may use `direct_task`. */
function addMaster(roomName: string, agentName: string) {
  const sql = `WITH r AS (SELECT id, workspace_id, lead_principal_id FROM room WHERE name = '${roomName}'),
p AS (INSERT INTO principal (workspace_id, kind, display_name) SELECT workspace_id, 'agent', '${agentName}' FROM r RETURNING id),
d AS (INSERT INTO agent_definition (workspace_id, principal_id, version, kind, template_key, scope, room_id, model_route, tool_grant, system_prompt, direction)
  SELECT r.workspace_id, p.id, 1, 'room_master', 'room-master', 'room', r.id, 'turns.default', ARRAY['get','reply','direct_task'], 'You are the room master.', 'Be brief.' FROM r, p),
m AS (INSERT INTO room_member (workspace_id, room_id, principal_id, access, added_by)
  SELECT r.workspace_id, r.id, p.id, 'direct', r.lead_principal_id FROM r, p)
UPDATE room SET master_agent_id = (SELECT id FROM p) WHERE name = '${roomName}';`;
  execFileSync('docker', [
    'exec',
    '-i',
    pgContainer,
    'psql',
    '-U',
    'postgres',
    '-d',
    pgDb,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    sql,
  ]);
}

/** One value from the test database (the person's id, which the scripted agent must name). */
function scalar(sql: string): string {
  return execFileSync(
    'docker',
    ['exec', '-i', pgContainer, 'psql', '-U', 'postgres', '-d', pgDb, '-tA', '-c', sql],
    { encoding: 'utf8' },
  ).trim();
}

test('attempts: stop is confirmed and never restarts by itself; a directed restart reports and finishes', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const houseName = `Attempts House ${run}`;
  const roomName = `Attempts Room ${run}`;
  const agentName = `QA Agent ${run}`;
  const title = `Verify login [fake:hang] ${run}`;

  await page.goto(inviteUrl);
  await page.getByLabel('Display name').fill(`Admin ${run}`);
  await page.getByLabel(/Password/).fill(password);
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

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
  addAgent(roomName, agentName, 'verify');

  await page.goto(`${roomHref}?panel=tasks`);
  const panel = page.getByRole('complementary', { name: 'Tasks' });
  await panel.getByRole('button', { name: 'New task' }).click();
  await panel.getByLabel('Title').fill(title);
  await panel.getByLabel('Brief').fill('Check the login form [fake:hang]');
  await panel.getByLabel('Expected result').fill('A finding');
  await panel.getByLabel('Kind').selectOption('verify');
  await panel.getByLabel('Assignee').selectOption({ label: `${agentName} (Agent)` });
  await panel.getByRole('button', { name: 'Create task' }).click();
  await panel.getByRole('link', { name: title }).click();

  // Attempt 1 runs and saves its checkpoint; the controller may stop it.
  const attempt1 = page.getByTestId('attempt-row').filter({ hasText: 'Attempt 1' });
  await expect(attempt1.getByTestId('attempt-state')).toHaveText('Running', { timeout: 90_000 });
  await expect(attempt1.getByText('Next: verify the form')).toBeVisible({ timeout: 90_000 });
  await attempt1.getByRole('button', { name: 'Stop' }).click();
  await expect(attempt1.getByTestId('attempt-state')).toHaveText('Stopped (confirmed)', {
    timeout: 60_000,
  });
  await expect(attempt1).toContainText('Evidence:');
  // What the stopped attempt said last is kept as evidence, labelled, never as the task's result.
  const late = attempt1.getByTestId('late-result');
  await expect(late.locator('summary')).toHaveText('Late result from attempt 1 · evidence only');

  // INV-20: a person's stop waits for a person; no attempt 2 appears by itself.
  const banner = page.getByTestId('recovering-banner');
  await expect(banner).toContainText('Attempt 1 stopped · waiting for a restart');
  await page.waitForTimeout(5_000);
  await expect(page.getByTestId('attempt-row')).toHaveCount(1);

  // The restart carries a direction; attempt 2 reports and the task is Done.
  await banner.getByLabel('Direction for the next attempt (optional)').fill('[fake:report] go on');
  await banner.getByRole('button', { name: 'Restart', exact: true }).click();
  await expect(page.getByTestId('task-status')).toContainText('Done', { timeout: 120_000 });
  await expect(page.getByTestId('attempt-row').filter({ hasText: 'Attempt 2' })).toContainText(
    'Restarted by a person after attempt 1 stopped',
  );
  await expect(page.getByTestId('recovering-banner')).toHaveCount(0);
  // The task's result is the report, not the late result.
  const result = page.getByRole('region', { name: 'Result' });
  await expect(result).toContainText('Verified by the scripted attempt model.');
  await expect(result).not.toContainText('still checking');
  await expect(attempt1.getByTestId('late-result')).toHaveCount(1);

  // request_input: the agent asks the person, the person replies in the thread from the page, and
  // the task continues on the same attempt and reports.
  const personId = scalar(`SELECT id FROM principal WHERE display_name = 'Admin ${run}'`);
  const askTitle = `Verify signup ${run}`;
  await page.goto(`${roomHref}?panel=tasks`);
  const tasks = page.getByRole('complementary', { name: 'Tasks' });
  await tasks.getByRole('button', { name: 'New task' }).click();
  await tasks.getByLabel('Title').fill(askTitle);
  await tasks.getByLabel('Brief').fill(`Check the signup form [fake:ask=${personId}]`);
  await tasks.getByLabel('Expected result').fill('A finding');
  await tasks.getByLabel('Kind').selectOption('verify');
  await tasks.getByLabel('Assignee').selectOption({ label: `${agentName} (Agent)` });
  await tasks.getByRole('button', { name: 'Create task' }).click();
  await tasks.getByRole('link', { name: askTitle }).click();
  const input = page.getByTestId('input-banner');
  await expect(input).toContainText(`Waiting for Admin ${run}: Which environment should I use?`, {
    timeout: 90_000,
  });
  await input.getByLabel('Your reply').fill('Use staging [fake:answered]');
  await input.getByRole('button', { name: 'Reply' }).click();
  await expect(page.getByTestId('task-status')).toContainText('Done', { timeout: 120_000 });
  await expect(page.getByTestId('input-banner')).toHaveCount(0);
  await expect(page.getByTestId('attempt-row')).toHaveCount(1);
});

// Recovery: kill the agent process twice (one automatic restart, then escalation), the room master
// restarts it with `direct_task` (attempt 3 reports), then a running reply chip is stopped. Needs a
// second single-use invite and the worker container:
//   KOINOS_E2E_ATTEMPTS_INVITE_URL2, KOINOS_E2E_WORKER_CONTAINER
const inviteUrl2 = process.env.KOINOS_E2E_ATTEMPTS_INVITE_URL2 ?? '';
const workerContainer = process.env.KOINOS_E2E_WORKER_CONTAINER ?? '';

function killAgentProcess(): void {
  execFileSync('docker', [
    'exec',
    workerContainer,
    'sh',
    '-c',
    'for p in /proc/[0-9]*; do grep -qa "[o]pencode" $p/cmdline 2>/dev/null && kill -KILL ${p#/proc/}; done; true',
  ]);
}

test('recovery: kill, automatic restart, escalation, master directed restart; then Stop on a reply chip', async ({
  page,
}) => {
  test.skip(!inviteUrl2 || !workerContainer, 'the recovery e2e inputs are not set');
  test.setTimeout(360_000);
  const roomName = `Recovery Room ${run}`;
  const agentName = `QA Agent R ${run}`;
  const title = `Verify cart [fake:hang] ${run}`;

  await page.goto(inviteUrl2);
  await page.getByLabel('Display name').fill(`Admin R ${run}`);
  await page.getByLabel(/Password/).fill(password);
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);
  await page.goto('/admin?tab=houses');
  await page.getByLabel('House name').fill(`Recovery House ${run}`);
  await page.getByRole('button', { name: 'Create House' }).click();
  await page
    .getByTestId('admin-house')
    .getByRole('link', { name: `Recovery House ${run}` })
    .click();
  await page.getByLabel('Room name').fill(roomName);
  await page.getByRole('button', { name: 'Create room' }).click();
  const roomLink = page
    .getByTestId('house-room')
    .getByRole('link', { name: roomName, exact: true });
  await expect(roomLink).toBeVisible();
  const roomHref = (await roomLink.getAttribute('href')) ?? '';
  addAgent(roomName, agentName, 'verify');
  const master = `Master R ${run}`;
  addMaster(roomName, master);

  await page.goto(`${roomHref}?panel=tasks`);
  const panel = page.getByRole('complementary', { name: 'Tasks' });
  await panel.getByRole('button', { name: 'New task' }).click();
  await panel.getByLabel('Title').fill(title);
  await panel.getByLabel('Brief').fill('Check the cart [fake:hang]');
  await panel.getByLabel('Expected result').fill('A finding');
  await panel.getByLabel('Kind').selectOption('verify');
  await panel.getByLabel('Assignee').selectOption({ label: `${agentName} (Agent)` });
  await panel.getByRole('button', { name: 'Create task' }).click();
  await panel.getByRole('link', { name: title }).click();
  const taskId = page.url().split('/tasks/')[1]?.split(/[/?#]/)[0] ?? '';

  // Kill 1: attempt 1 fails with the exit as evidence, one automatic restart carries its checkpoint.
  const row = (n: number) => page.locator(`[data-testid=attempt-row][data-attempt="${n}"]`);
  await expect(row(1).getByTestId('attempt-state')).toHaveText('Running', { timeout: 90_000 });
  await expect(row(1).getByText('Next: verify the form')).toBeVisible({ timeout: 90_000 });
  killAgentProcess();
  await expect(row(1).getByTestId('attempt-state')).toHaveText('Failed', { timeout: 60_000 });
  await expect(row(2).getByTestId('attempt-state')).toHaveText('Running', { timeout: 90_000 });
  await expect(row(2)).toContainText('Attempt 1 failed · restarting from checkpoint');
  await expect(row(2).getByText('Next: verify the form')).toBeVisible();

  // Kill 2: no third attempt by itself; the task needs a person's direction.
  killAgentProcess();
  await expect(page.getByTestId('recovering-banner')).toContainText('Needs your direction', {
    timeout: 60_000,
  });
  await page.waitForTimeout(5_000);
  await expect(page.getByTestId('attempt-row')).toHaveCount(2);

  // The room master restarts it with direct_task: attempt 3 reports.
  const say = async (text: string, agent: string): Promise<void> => {
    await page.goto(roomHref);
    await page.getByRole('button', { name: agent, exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  await say(`Please restart the cart task [fake:direct=${taskId}]`, master);
  await page.goto(`/tasks/${taskId}`);
  await expect(page.getByTestId('task-status')).toContainText('Done', { timeout: 150_000 });
  await expect(page.getByTestId('attempt-row')).toHaveCount(3);

  // Stop on a running reply chip: the server allows it, the run stops, the chip fails with Retry.
  await say('Hold on a moment [fake:hold]', master);
  const chip = page.getByTestId('reply-chip').filter({ hasText: 'Answering…' });
  await expect(chip).toBeVisible({ timeout: 90_000 });
  await chip.getByRole('button', { name: 'Stop' }).click();
  const stopped = page.getByTestId('reply-chip').filter({ hasText: 'Failed' });
  await expect(stopped).toBeVisible({ timeout: 60_000 });
  await expect(stopped.getByRole('button', { name: 'Retry' })).toBeVisible();
});
