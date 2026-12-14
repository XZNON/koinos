import { execFileSync } from 'node:child_process';
import { expect, test, type Browser, type Page } from '@playwright/test';

// Local only; needs the stack up (postgres, web, ui; no worker is needed) like places.spec.ts:
//   KOINOS_E2E_HANDOFFS_INVITE_URL  a fresh `koinos invite-admin` link (single use)
//   KOINOS_E2E_PG_CONTAINER and KOINOS_E2E_PG_DB  a `docker exec ... psql` target for seeding
// Two browser contexts: Asha (admin, room lead, publisher) and Casey (full grant). Journey steps 8 and
// 11 of 10 without the agent turn (that needs the worker and a fake provider): a lease is offered,
// accepted on the Handoff offer screen and returned; then an approved send is retired by a transfer.
// The read-only agent answer and the running-attempt banner are proved by the real-Postgres tests.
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

test('lease then transfer: control bar, offer screen, Control changed, retired approval', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const asha = await newPage(browser);
  const casey = await newPage(browser);
  await acceptInvite(asha, inviteUrl, `Asha ${run}`);

  await asha.goto('/admin?tab=houses');
  await asha.getByLabel('House name').fill(`Control ${run}`);
  await asha.getByRole('button', { name: 'Create House' }).click();
  await asha
    .getByTestId('admin-house')
    .getByRole('link', { name: `Control ${run}` })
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
  psql(
    `INSERT INTO forge_installation (installation_id, workspace_id, cloud_id, site_url, environment_id)
     SELECT 'inst-${run}', workspace_id, 'cloud-${run}', 'https://${run}.atlassian.net', 'env-1' FROM room WHERE id = '${roomId}' ON CONFLICT DO NOTHING`,
  );
  psql(
    `UPDATE room_member SET roles = ARRAY['publisher'] WHERE room_id = '${roomId}'
     AND principal_id = (SELECT lead_principal_id FROM room WHERE id = '${roomId}')`,
  );

  // Step 8: Asha lends control to Casey; Casey accepts on the offer screen.
  await asha.goto(roomPath);
  await expect(asha.getByTestId('control-bar-text')).toHaveText('You lead');
  await asha.getByRole('button', { name: 'Offer control…' }).click();
  await asha.getByLabel('To').selectOption({ label: `Casey ${run}` });
  await asha.getByLabel(/^Minutes/).fill('45');
  // INV-22: control moves behind Asha's page (the generation is bumped), then she submits the stale form.
  psql(`UPDATE room SET control_generation = control_generation + 1 WHERE id = '${roomId}'`);
  await asha.getByRole('button', { name: 'Offer control', exact: true }).click();
  await expect(asha.getByTestId('control-changed')).toContainText('Control changed');
  // Nothing typed is lost, and the page reloaded the generation: the same form now goes through.
  await expect(asha.getByLabel('To')).toHaveValue(/.+/);
  await expect(asha.getByLabel(/^Minutes/)).toHaveValue('45');
  await expect(asha.getByTestId('control-bar-text')).toHaveText('You lead');
  await expect
    .poll(() => psql(`SELECT count(*) FROM handoff WHERE room_id = '${roomId}'`))
    .toBe('0');
  await asha.getByRole('button', { name: 'Offer control', exact: true }).click();
  await expect(asha.getByTestId('control-bar-text')).toContainText(`Offered to Casey ${run}`);

  await casey.goto('/home');
  await casey.getByRole('link', { name: /Control lease/ }).click();
  await expect(casey.getByTestId('handoff-state')).toHaveText('Waiting for an answer');
  await casey.getByRole('button', { name: 'Accept' }).click();
  await expect(casey.getByTestId('handoff-state')).toHaveText('Active');
  await casey.goto(roomPath);
  await expect(casey.getByTestId('control-bar-text')).toContainText('You have control until');
  await expect(casey.getByTestId('read-only-hint')).toHaveCount(0);
  await expect(asha.getByTestId('control-bar-text')).toContainText(
    `Casey ${run} has control until`,
    {
      timeout: 20_000,
    },
  );
  await expect(asha.getByTestId('read-only-hint')).toHaveText('Agents answer you read-only');

  // Return: Asha's bar shows "You lead" again.
  await casey.getByRole('button', { name: 'Return' }).click();
  await expect(asha.getByTestId('control-bar-text')).toHaveText('You lead', { timeout: 20_000 });

  // Step 11: an approved send, then a transfer retires the approval.
  await asha.goto(`${roomPath}?panel=drafts`);
  await asha.getByRole('button', { name: 'New draft' }).click();
  await asha.getByLabel('Draft title').fill('Status update');
  await asha.getByLabel('Draft text').fill('Shipped today.');
  await asha.getByRole('button', { name: 'Create draft' }).click();
  await asha.getByLabel('Jira issue').fill('CKO-1');
  await asha.getByRole('button', { name: 'Propose send' }).click();
  const card = asha.getByTestId('send-card');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card).toContainText('Approved by');

  await asha.goto(roomPath);
  await asha.getByRole('button', { name: 'Offer control…' }).click();
  await asha.getByLabel(/Hand over leadership/).check();
  await asha.getByLabel('To').selectOption({ label: `Casey ${run}` });
  await asha.getByRole('button', { name: 'Offer transfer' }).click();
  await casey.goto('/home');
  await casey.getByRole('link', { name: /Transfer/ }).click();
  await casey.getByRole('button', { name: 'Accept' }).click();
  await expect(casey.getByTestId('handoff-state')).toHaveText('Accepted');

  await asha.goto(`${roomPath}?panel=drafts`);
  await asha.getByRole('link', { name: 'Status update' }).click();
  await expect(asha.getByTestId('send-card')).toContainText(
    'Approval retired · transfer · needs fresh approval',
  );
});
