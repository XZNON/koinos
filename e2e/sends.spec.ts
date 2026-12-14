import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

// Local only; needs the whole stack up, like places.spec.ts:
//   KOINOS_E2E_PLACES_INVITE_URL  a fresh `koinos invite-admin` link (single use)
//   KOINOS_E2E_PG_CONTAINER and KOINOS_E2E_PG_DB  a `docker exec ... psql` target for seeding
// Standalone cannot confirm (the Forge page does, DN-4), so this spec stops at "Confirm in Jira";
// the confirm and Check again steps against the fake Jira are the real-Postgres tests in
// apps/web/test/sends-jira.int.test.ts. Skipped when the link is unset.
const inviteUrl = process.env.KOINOS_E2E_PLACES_INVITE_URL ?? '';
const pgContainer = process.env.KOINOS_E2E_PG_CONTAINER ?? '';
const pgDb = process.env.KOINOS_E2E_PG_DB ?? '';

test.skip(
  !inviteUrl || !pgContainer || !pgDb,
  'the e2e invite link and Postgres target are not set',
);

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

test('send flow: draft, propose, approve, then an unknown outcome shows the P0 bar everywhere', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto(inviteUrl);
  await page.getByLabel('Display name').fill(`Publisher ${run}`);
  await page.getByLabel(/Password/).fill('e2e-password-123');
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

  await page.goto('/admin?tab=houses');
  await page.getByLabel('House name').fill(`Sends ${run}`);
  await page.getByRole('button', { name: 'Create House' }).click();
  await page
    .getByTestId('admin-house')
    .getByRole('link', { name: `Sends ${run}` })
    .click();
  await page.getByLabel('Room name').fill(`Room ${run}`);
  await page.getByRole('button', { name: 'Create room' }).click();
  const link = page
    .getByTestId('house-room')
    .getByRole('link', { name: `Room ${run}`, exact: true });
  await expect(link).toBeVisible();
  const roomId = ((await link.getAttribute('href')) ?? '').split('/').pop() ?? '';
  expect(roomId).not.toBe('');

  // Seed: a live installation and the publisher role for the room's lead (this person).
  psql(
    `INSERT INTO forge_installation (installation_id, workspace_id, cloud_id, site_url, environment_id)
     SELECT 'inst-${run}', workspace_id, 'cloud-${run}', 'https://${run}.atlassian.net', 'env-1' FROM room WHERE id = '${roomId}' ON CONFLICT DO NOTHING`,
  );
  psql(
    `UPDATE room_member SET roles = ARRAY['publisher'] WHERE room_id = '${roomId}'
     AND principal_id = (SELECT lead_principal_id FROM room WHERE id = '${roomId}')`,
  );

  // 1. The controller saves a draft and proposes a send to CKO-1.
  await page.goto(`/rooms/${roomId}?panel=drafts`);
  await page.getByRole('button', { name: 'New draft' }).click();
  await page.getByLabel('Draft title').fill('Status update');
  await page.getByLabel('Draft text').fill('Shipped **today**.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Status update' })).toBeVisible();
  await page.getByLabel('Jira issue').fill('CKO-1');
  await page.getByRole('button', { name: 'Propose send' }).click();
  const card = page.getByTestId('send-card');
  await expect(card).toContainText('Proposed; waiting for approval');

  // 2. The publisher approves; standalone then offers "Confirm in Jira", not a confirm.
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card).toContainText('Approved by');
  await expect(card.getByRole('button', { name: 'Confirm in Jira' })).toBeVisible();

  // 3. A seeded unknown action shows the P0 bar on every screen, with no way to dismiss it.
  psql(
    `WITH a AS (SELECT a.id AS artifact_id, r.id AS revision_id, a.workspace_id, a.room_id, rm.lead_principal_id AS lead
                FROM artifact a JOIN artifact_revision r ON r.artifact_id = a.id AND r.rev_no = a.head_rev_no
                JOIN room rm ON rm.id = a.room_id WHERE a.room_id = '${roomId}'),
          act AS (INSERT INTO action (workspace_id, room_id, artifact_id, artifact_revision_id, connector, operation, target, audience, created_by, state, claimed_by, claimed_at, uncertain_since)
                  SELECT workspace_id, room_id, artifact_id, revision_id, 'jira', 'comment.create',
                         '{"cloudId":"cloud-${run}","issueKey":"CKO-2"}', '{"issue":true}', lead, 'unknown', lead, now(), now() FROM a RETURNING id, workspace_id, room_id, claimed_by)
     INSERT INTO notification (workspace_id, principal_id, priority, kind, room_id, subject_kind, subject_id, dedupe_key)
     SELECT workspace_id, claimed_by, 0, 'action.unknown', room_id, 'action', id, 'action.unknown:' || id FROM act`,
  );
  await page.goto('/home');
  const bar = page.getByTestId('p0-bar');
  await expect(bar).toContainText('could not confirm', { timeout: 20_000 });
  await expect(bar).toContainText('Nothing will be sent again automatically');
  await expect(bar.getByText('Check in Jira')).toBeVisible();
  await expect(bar.getByRole('button', { name: /dismiss|close/i })).toHaveCount(0);
  await page.goto('/inbox');
  await expect(page.getByTestId('p0-bar')).toBeVisible({ timeout: 20_000 });

  // 4. The bar leads to the send, whose card offers the check and Send again (publisher).
  await page.getByTestId('p0-bar').getByRole('link', { name: 'Open the send' }).click();
  const unknown = page.locator('[data-testid="send-card"][data-state="unknown"]');
  await expect(unknown.getByRole('button', { name: 'Check in Jira' })).toBeVisible();
  await expect(unknown.getByRole('button', { name: 'Send again' })).toBeVisible();
});
