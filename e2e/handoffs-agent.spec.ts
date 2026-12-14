import { execFileSync } from 'node:child_process';
import { expect, test, type Browser, type Page } from '@playwright/test';

// Local only; journey step 8's agent turn and the transfer banner. Needs the stack with the worker and the
// scripted provider, as judgments.spec.ts does:
//   web and worker started with KOINOS_MODELS_CONFIG=config/models.fake.yaml, KOINOS_FAKE_PROVIDER_URL
//     (and its key variable), the same KOINOS_SERVICE_TOKEN in both, the worker's KOINOS_INTERNAL_URL at web;
//   `tsx --conditions=source packages/testkit/src/fake-provider-bin.ts` serving KOINOS_FAKE_PROVIDER_URL;
//   KOINOS_E2E_HANDOFFS_INVITE_URL  a fresh `koinos invite-admin` link (single use);
//   KOINOS_E2E_PG_CONTAINER and KOINOS_E2E_PG_DB  a `docker exec ... psql` target for seeding.
// What is real: the room, the lease, the mention, and the server marking the reply request and its run
// read-only (INV-10); the worker and the fake provider run, but locally the run process exits (no OpenCode
// runner), so no answer is produced. What is seeded: the room master agent, the agent's answer message
// (a row tied to that real read-only run), and the running attempt (an `attempt` row no worker runs).
// What it proves in the browser: the Read-only label is drawn from the run's flag, the hint and the
// banner wording, "Cancel running work" for the grantor, and Cancel lifting the freeze. It does not
// prove an agent answering, nor the settle after an attempt ends (the real-Postgres tests do).
const inviteUrl = process.env.KOINOS_E2E_HANDOFFS_INVITE_URL ?? '';
const pgContainer = process.env.KOINOS_E2E_PG_CONTAINER ?? '';
const pgDb = process.env.KOINOS_E2E_PG_DB ?? '';
test.skip(
  !inviteUrl || !pgContainer || !pgDb,
  'the e2e invite link and Postgres target are not set',
);

const run = Date.now().toString(36);
const password = 'e2e-password-123';

function psql(sql: string): string {
  return execFileSync(
    'docker',
    [
      'exec',
      '-i',
      pgContainer,
      'psql',
      '-U',
      'postgres',
      '-d',
      pgDb,
      '-tA',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      sql,
    ],
    { encoding: 'utf8' },
  ).trim();
}

async function newPage(browser: Browser): Promise<Page> {
  return (await browser.newContext()).newPage();
}

async function acceptInvite(page: Page, link: string, displayName: string) {
  await page.goto(link);
  await page.getByLabel('Display name').fill(displayName);
  await page.getByLabel(/Password/).fill(password);
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);
}

test('under a lease the lead gets a Read-only answer; a transfer waits for a running attempt', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const asha = await newPage(browser);
  const casey = await newPage(browser);
  await acceptInvite(asha, inviteUrl, `Asha ${run}`);

  await asha.goto('/admin?tab=houses');
  await asha.getByLabel('House name').fill(`Agent ${run}`);
  await asha.getByRole('button', { name: 'Create House' }).click();
  await asha
    .getByTestId('admin-house')
    .getByRole('link', { name: `Agent ${run}` })
    .click();
  const houseUrl = new URL(asha.url()).pathname;
  await asha.getByLabel('Invite by email').fill(`casey-${run}@example.test`);
  await asha.getByLabel('Grant level').selectOption('full');
  await asha.getByRole('button', { name: 'Create invitation' }).click();
  const caseyLink = await asha.getByLabel('One-time link').inputValue();
  await asha.getByRole('button', { name: 'Close' }).click();
  await acceptInvite(casey, caseyLink, `Casey ${run}`);

  await asha.goto(houseUrl);
  await asha.getByLabel('Room name').fill(`Room ${run}`);
  await asha.getByRole('button', { name: 'Create room' }).click();
  const link = asha
    .getByTestId('house-room')
    .getByRole('link', { name: `Room ${run}`, exact: true });
  await expect(link).toBeVisible();
  const roomPath = (await link.getAttribute('href')) ?? '';
  const roomId = roomPath.split('/').pop() ?? '';

  // A room master (no screen creates one): a disposable agent, as tasks.spec.ts seeds its specialist.
  psql(
    `WITH r AS (SELECT id, workspace_id, lead_principal_id FROM room WHERE id = '${roomId}'),
p AS (INSERT INTO principal (workspace_id, kind, display_name) SELECT workspace_id, 'agent', 'Master ${run}' FROM r RETURNING id, workspace_id),
d AS (INSERT INTO agent_definition (workspace_id, principal_id, version, kind, template_key, scope, room_id, model_route, tool_grant, system_prompt, direction)
  SELECT p.workspace_id, p.id, 1, 'room_master', 'room-master', 'room', r.id, 'turns.default', ARRAY['get','reply'], 'You are the room master.', 'Be brief.' FROM p, r),
u AS (UPDATE room SET master_agent_id = (SELECT id FROM p) WHERE id = '${roomId}')
INSERT INTO room_member (workspace_id, room_id, principal_id, access, added_by)
  SELECT r.workspace_id, r.id, p.id, 'direct', r.lead_principal_id FROM r, p;`,
  );

  // Casey holds a lease; Asha's turn is answered read-only.
  await asha.goto(roomPath);
  await asha.getByRole('button', { name: 'Offer control…' }).click();
  await asha.getByLabel('To').selectOption({ label: `Casey ${run}` });
  await asha.getByRole('button', { name: 'Offer control', exact: true }).click();
  await casey.goto('/home');
  await casey.getByRole('link', { name: /Control lease/ }).click();
  await casey.getByRole('button', { name: 'Accept' }).click();
  await expect(casey.getByTestId('handoff-state')).toHaveText('Active');

  await asha.goto(roomPath);
  await expect(asha.getByTestId('read-only-hint')).toBeVisible({ timeout: 20_000 });
  await asha.getByRole('group', { name: 'Address agents' }).getByRole('button').first().click();
  await asha
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill('Please answer this question.');
  await asha.getByRole('button', { name: 'Send', exact: true }).click();
  // The server marks the request and its run read-only at mention time (INV-10). The local stack has no
  // OpenCode runner (the run process exits), so the answer is a seeded agent message tied to that run;
  // the browser then proves the `Read-only` label comes from the run's flag.
  await expect
    .poll(() => psql(`SELECT read_only FROM reply_request WHERE room_id = '${roomId}'`), {
      timeout: 30_000,
    })
    .toBe('t');
  await expect
    .poll(() => psql(`SELECT count(*) FROM run WHERE read_only AND room_id = '${roomId}'`))
    .toBe('1');
  psql(
    `INSERT INTO message (workspace_id, room_id, seq, author_principal_id, real_principal_id, body, run_id)
     SELECT m.workspace_id, m.room_id, (SELECT coalesce(max(seq),0)+1 FROM message WHERE room_id = m.room_id),
            r.master_agent_id, r.master_agent_id, 'Here is a read-only answer.',
            (SELECT id FROM run WHERE read_only AND room_id = m.room_id LIMIT 1)
     FROM message m JOIN room r ON r.id = m.room_id WHERE m.room_id = '${roomId}' LIMIT 1`,
  );
  await asha.reload();
  await expect(asha.getByTestId('read-only-label').first()).toBeVisible({ timeout: 20_000 });

  // Casey returns control; a task with a running attempt makes a room transfer wait.
  await casey.goto(roomPath);
  await casey.getByRole('button', { name: 'Return' }).click();
  await expect(asha.getByTestId('control-bar-text')).toHaveText('You lead', { timeout: 20_000 });

  await asha.goto(`${roomPath}?panel=tasks`);
  const panel = asha.getByRole('complementary', { name: 'Tasks' });
  const title = `Checkout ${run}`;
  await panel.getByRole('button', { name: 'New task' }).click();
  await panel.getByLabel('Title').fill(title);
  await panel.getByLabel('Brief').fill('Check it');
  await panel.getByLabel('Expected result').fill('A finding');
  await panel.getByLabel('Kind').selectOption('verify');
  await panel.getByRole('button', { name: 'Create task' }).click();
  await panel
    .getByTestId('task-card')
    .filter({ hasText: title })
    .getByRole('link', { name: title })
    .click();
  await asha.getByLabel('Assignee').selectOption({ label: `Asha ${run}` });
  await asha.getByRole('button', { name: 'Assign' }).click();
  await asha.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(asha.getByTestId('task-status')).toContainText('Active');
  psql(
    `INSERT INTO attempt (workspace_id, task_id, attempt_no, executor_kind, executor_principal_id, state)
     SELECT workspace_id, id, 1, 'internal', assignee_principal_id, 'running' FROM task WHERE room_id = '${roomId}'`,
  );

  await asha.goto(roomPath);
  await asha.getByRole('button', { name: 'Offer control…' }).click();
  await asha.getByLabel(/Hand over leadership/).check();
  await asha.getByLabel('To').selectOption({ label: `Casey ${run}` });
  await asha.getByRole('button', { name: 'Offer transfer' }).click();
  await casey.goto('/home');
  await casey.getByRole('link', { name: /Transfer/ }).click();
  await casey.getByRole('button', { name: 'Accept' }).click();
  await expect(casey.getByTestId('handoff-state')).toHaveText('Waiting for running work');

  const banner = asha.getByTestId('transfer-banner');
  await expect(banner).toContainText(`Transfer to Casey ${run} waits for running work`, {
    timeout: 20_000,
  });
  await expect(banner).toContainText(`${title} (attempt 1)`);
  await expect(banner.getByRole('button', { name: 'Cancel running work' })).toBeVisible();
  await expect(asha.getByTestId('paused-hint')).toHaveText(
    'New agent work is paused during the transfer',
  );
  // The grantor cancels the transfer; the freeze lifts and the bar returns.
  await asha
    .getByTestId('control-bar')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(asha.getByTestId('control-bar-text')).toHaveText('You lead', { timeout: 20_000 });
  await expect(asha.getByTestId('transfer-banner')).toHaveCount(0);
});
