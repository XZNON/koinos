import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

// Needs the stack up (web + ui; no worker is needed for this path) and a fresh admin invitation from
// the CLI, as in skeleton.spec.ts:
//   KOINOS_E2E_TASKS_INVITE_URL  the link printed by `koinos invite-admin` (single use)
// Everything else goes through the UI. Skipped when the link is unset.
// The agent path also needs a way to insert disposable agents into the test database (there is no
// screen that creates a specialist agent): KOINOS_E2E_PG_CONTAINER and KOINOS_E2E_PG_DB, a
// `docker exec ... psql` target, local only. Without them that part of the test is skipped.
const pgContainer = process.env.KOINOS_E2E_PG_CONTAINER ?? '';
const pgDb = process.env.KOINOS_E2E_PG_DB ?? '';
const inviteUrl = process.env.KOINOS_E2E_TASKS_INVITE_URL ?? '';
test.skip(!inviteUrl, 'KOINOS_E2E_TASKS_INVITE_URL is not set');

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

test('tasks: create, assign, accept, report; the result shows on the board, the page and in the room', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const houseName = `Tasks House ${run}`;
  const roomName = `Tasks Room ${run}`;
  const title = `Verify checkout ${run}`;

  await page.goto(inviteUrl);
  await page.getByLabel('Display name').fill(`Admin ${run}`);
  await page.getByLabel(/Password/).fill(password);
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

  // A House and a room; the admin leads it.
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

  // The board starts empty, and the server says the lead may create a task.
  await page.goto(`${roomHref}?panel=tasks`);
  const panel = page.getByRole('complementary', { name: 'Tasks' });
  await expect(panel.getByText('No tasks yet.')).toBeVisible();
  await panel.getByRole('button', { name: 'New task' }).click();
  await panel.getByLabel('Title').fill(title);
  await panel.getByLabel('Brief').fill('Check the checkout form end to end');
  await panel.getByLabel('Expected result').fill('A pass or fail with the finding');
  await panel.getByLabel('Kind').selectOption('verify');
  await panel.getByRole('button', { name: 'Create task' }).click();
  const card = panel.getByTestId('task-card').filter({ hasText: title });
  await expect(card).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Unassigned' })).toBeVisible();

  // The Task page: the lead assigns it to themself; it is offered, then accepted.
  await card.getByRole('link', { name: title }).click();
  await expect(page.getByTestId('task-status')).toContainText('verify');
  await page.getByLabel('Assignee').selectOption({ label: `Admin ${run}` });
  await page.getByRole('button', { name: 'Assign' }).click();
  await expect(page.getByTestId('task-status')).toContainText('Offered');
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByTestId('task-status')).toContainText('Active');

  // The assignee's report closes it (no reviewer); the result is shown on the page.
  await page.getByLabel('Summary').fill('The submit button is hidden on mobile');
  await page.getByLabel('Outcome').selectOption('fail');
  await page.getByRole('button', { name: 'Report result' }).click();
  await expect(page.getByTestId('task-status')).toContainText('Done');
  await expect(
    page.getByRole('region', { name: 'Result' }).getByText('The submit button is hidden on mobile'),
  ).toBeVisible();
  // Nothing is offered once the task is done.
  await expect(page.getByRole('button', { name: 'Report result' })).toHaveCount(0);

  // The result card appears in the room timeline, even in a room with no messages.
  await page.goto(`${roomHref}?panel=tasks`);
  const activity = page.getByRole('button', { name: /^Activity/ });
  await expect(activity).toBeVisible({ timeout: 20_000 });
  if ((await activity.getAttribute('aria-expanded')) !== 'true') await activity.click();
  const event = page
    .getByTestId('timeline-event')
    .filter({ hasText: 'The submit button is hidden on mobile' });
  await expect(event).toBeVisible({ timeout: 20_000 });
  await expect(event).toContainText(`reported on "${title}": fail`);
  await expect(page.getByRole('region', { name: 'Done' }).getByText(title)).toBeVisible();

  // The agent path: an agent that does not accept the kind leaves the task queued for the lead; one
  // that does takes it, and the page shows it active. (No worker runs here, so the run stays queued.)
  if (pgContainer && pgDb) {
    const docAgent = `Doc Agent ${run}`;
    const qaAgent = `QA Agent ${run}`;
    addAgent(roomName, docAgent, 'work');
    addAgent(roomName, qaAgent, 'verify');
    const agentTitle = `Verify cart ${run}`;
    await page.goto(`${roomHref}?panel=tasks`);
    const tasks = page.getByRole('complementary', { name: 'Tasks' });
    await tasks.getByRole('button', { name: 'New task' }).click();
    await tasks.getByLabel('Title').fill(agentTitle);
    await tasks.getByLabel('Brief').fill('Check the cart');
    await tasks.getByLabel('Expected result').fill('A finding');
    await tasks.getByLabel('Kind').selectOption('verify');
    await tasks.getByLabel('Assignee').selectOption({ label: `${docAgent} (Agent)` });
    await tasks.getByRole('button', { name: 'Create task' }).click();
    await tasks.getByRole('link', { name: agentTitle }).click();
    await expect(page.getByTestId('queued-for')).toHaveText(
      `Queued for Admin ${run}: ${docAgent} does not accept verify`,
    );
    await expect(page.getByTestId('task-status')).toContainText('Unassigned');
    await page.getByLabel('Assignee').selectOption({ label: `${qaAgent} (Agent)` });
    await page.getByRole('button', { name: 'Assign' }).click();
    await expect(page.getByTestId('task-status')).toContainText('Active');
    await expect(page.getByTestId('queued-for')).toHaveCount(0);
    // Open work shows on Home under My tasks, and the link lands on the list.
    await page.goto('/home#my-tasks');
    await expect(page.getByTestId('my-task').filter({ hasText: agentTitle })).toBeVisible();
  }

  // Home lists it under My tasks only while open: done tasks drop off.
  await page.goto('/home#my-tasks');
  await expect(page.getByRole('region', { name: 'My tasks' })).toBeVisible();
  await expect(page.getByTestId('my-task').filter({ hasText: title })).toHaveCount(0);
});
