import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

// Local only; needs the compose stack with demo mode, like releases.spec.ts:
//   docker compose -f ops/compose.yaml -f ops/compose.local.yaml up -d --build postgres web worker
//   with KOINOS_DEMO_MODE_ALLOWED=true on web (no real provider is needed)
//   KOINOS_E2E_URL=http://localhost:8080
//   KOINOS_E2E_PLACES_INVITE_URL  a fresh `koinos invite-admin` link (single use)
//   KOINOS_E2E_PG_CONTAINER and KOINOS_E2E_PG_DB  a `docker exec ... psql` target for seeding;
//   the web container is the Postgres container name with `postgres-1` replaced by `web-1`.
// The workspace is seeded with the real `seed-demo` CLI. Skipped when unset.
const inviteUrl = process.env.KOINOS_E2E_PLACES_INVITE_URL ?? '';
const pgContainer = process.env.KOINOS_E2E_PG_CONTAINER ?? '';
const pgDb = process.env.KOINOS_E2E_PG_DB ?? '';

test.skip(
  !inviteUrl || !pgContainer || !pgDb,
  'the e2e invite link and Postgres target are not set',
);

const webContainer = pgContainer.replace(/postgres-1$/, 'web-1');
const run = Date.now().toString(36);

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

test('demo: switcher and badge, act as Ben hides Approve and Confirm, back to the real person', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto(inviteUrl);
  await page.getByLabel('Display name').fill(`Asha ${run}`);
  await page.getByLabel(/Password/).fill('e2e-password-123');
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

  // Before setup: no switcher, no badge, no amber bar; the Admin demo tab offers setup.
  await expect(page.getByTestId('persona-switcher')).toHaveCount(0);
  await expect(page.getByTestId('demo-badge')).toHaveCount(0);
  await page.goto('/admin?tab=demo');
  await expect(page.getByRole('heading', { name: 'Set up the Codegeist demo' })).toBeVisible();

  const workspaceId = psql(
    `SELECT workspace_id FROM principal WHERE display_name = 'Asha ${run}' LIMIT 1`,
  );
  const email = psql(
    `SELECT u.email FROM user_account u JOIN principal p ON p.user_account_id = u.id WHERE p.display_name = 'Asha ${run}'`,
  );
  // A standalone workspace has no Jira connector, so setup goes through the CLI (same setupDemo).
  execFileSync(
    'docker',
    [
      'exec',
      webContainer,
      'node',
      'dist/cli/main.js',
      'seed-demo',
      '--workspace',
      workspaceId,
      '--issue',
      'CKO-1',
      '--admin-email',
      email,
    ],
    { encoding: 'utf8', stdio: 'pipe' },
  );
  psql(
    `INSERT INTO forge_installation (installation_id, workspace_id, cloud_id, site_url, environment_id)
     VALUES ('inst-${run}', '${workspaceId}', 'cloud-${run}', 'https://${run}.atlassian.net', 'env-1') ON CONFLICT DO NOTHING`,
  );
  const frontend = psql(
    `SELECT id FROM room WHERE name = 'Frontend' AND workspace_id = '${workspaceId}' LIMIT 1`,
  );

  // After setup: the badge, the switcher and the "Drop the next Jira reply" tab.
  await page.goto('/home');
  await expect(page.getByTestId('demo-badge')).toHaveText('Demo workspace');
  const switcher = page.getByTestId('persona-switcher');
  await expect(switcher).toBeVisible();
  await expect(switcher.locator('option')).toHaveText([
    `You (Asha ${run}, as Asha)`,
    'Ben · Simulated',
    'Casey · Simulated',
  ]);
  await expect(page.getByTestId('amber-bar')).toHaveCount(0);
  await page.goto('/admin?tab=demo');
  await expect(page.getByRole('heading', { name: 'Drop the next Jira reply' })).toBeVisible();

  // As the real person: a draft and a proposed send, where Approve is offered (positive control).
  await page.goto(`/rooms/${frontend}?panel=drafts`);
  await page.getByRole('button', { name: 'New draft' }).click();
  await page.getByLabel('Draft title').fill('Status update');
  await page.getByLabel('Draft text').fill('Shipped today.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Status update' })).toBeVisible();
  await page.getByLabel('Jira issue').fill('CKO-1');
  await page.getByRole('button', { name: 'Propose send' }).click();
  const card = page.getByTestId('send-card');
  await expect(card).toContainText('Proposed; waiting for approval');
  await expect(card.getByRole('button', { name: 'Approve' })).toBeVisible();
  const draftUrl = page.url();

  // Act as Ben: the bar says so on every screen, and the card offers neither Approve nor Confirm.
  await switcher.selectOption({ label: 'Ben · Simulated' });
  const bar = page.getByTestId('amber-bar');
  await expect(bar).toHaveText(
    `Acting as Ben (Simulated). Actions are recorded as Ben, by Asha ${run}. Sending to Jira is off.`,
  );
  await page.goto(draftUrl);
  await expect(page.getByTestId('send-card')).toContainText('Proposed');
  await expect(bar).toBeVisible();
  for (const name of [/Approve/, /Confirm/, /Send again/, /Check/]) {
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  }
  await page.goto('/inbox');
  await expect(bar).toBeVisible();
  // The demo tab is hidden for the persona (not an admin).
  await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0);

  // Back to the real person: the bar is gone and Approve returns.
  await switcher.selectOption({ label: `You (Asha ${run}, as Asha)` });
  await expect(page.getByTestId('amber-bar')).toHaveCount(0);
  await page.goto(draftUrl);
  await expect(
    page.getByTestId('send-card').getByRole('button', { name: 'Approve' }),
  ).toBeVisible();
});
