import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

// Local only; needs the whole stack up, like sends.spec.ts:
//   KOINOS_E2E_PLACES_INVITE_URL  a fresh `koinos invite-admin` link (single use)
//   KOINOS_E2E_PG_CONTAINER and KOINOS_E2E_PG_DB  a `docker exec ... psql` target for seeding
// The browser cannot declare a decision on a save (the Draft screen carries the stored sources), so
// the "save on v2 clears the stale hold" step is the real-Postgres test in
// packages/core/src/watcher/watcher.int.test.ts. Skipped when the link is unset.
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

test('decisions: record, approve, a newer head stales the draft and holds the send, a backup clear needs a reason', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto(inviteUrl);
  await page.getByLabel('Display name').fill(`Lead ${run}`);
  await page.getByLabel(/Password/).fill('e2e-password-123');
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

  await page.goto('/admin?tab=houses');
  await page.getByLabel('House name').fill(`Decisions ${run}`);
  await page.getByRole('button', { name: 'Create House' }).click();
  await page
    .getByTestId('admin-house')
    .getByRole('link', { name: `Decisions ${run}` })
    .click();
  await page.getByLabel('Room name').fill(`Room ${run}`);
  await page.getByRole('button', { name: 'Create room' }).click();
  const link = page
    .getByTestId('house-room')
    .getByRole('link', { name: `Room ${run}`, exact: true });
  await expect(link).toBeVisible();
  const roomId = ((await link.getAttribute('href')) ?? '').split('/').pop() ?? '';
  expect(roomId).not.toBe('');

  // Seed: a live installation, every role the steps need for the room's lead, and the system principal.
  psql(
    `INSERT INTO forge_installation (installation_id, workspace_id, cloud_id, site_url, environment_id)
     SELECT 'inst-${run}', workspace_id, 'cloud-${run}', 'https://${run}.atlassian.net', 'env-1' FROM room WHERE id = '${roomId}' ON CONFLICT DO NOTHING`,
  );
  psql(
    `UPDATE room_member SET roles = ARRAY['publisher','decision_authority','editor','backup_reviewer','override_stale']
     WHERE room_id = '${roomId}' AND principal_id = (SELECT lead_principal_id FROM room WHERE id = '${roomId}')`,
  );

  // 1. Record a decision from a message and approve v1.
  await page.goto(`/rooms/${roomId}`);
  await page.getByLabel('Message').fill('We use REST for the public API');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByRole('button', { name: 'Record decision' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Record decision' });
  await dialog.getByLabel('Decision key').fill('api-style');
  await dialog.getByRole('button', { name: 'Propose decision' }).click();
  await page.goto(`/rooms/${roomId}?panel=decisions`);
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByTestId('decision-head')).toContainText('v1');

  // 2. A draft on v1 with a proposed send; approving v2 makes it Stale and holds the send.
  await page.goto(`/rooms/${roomId}?panel=drafts`);
  await page.getByRole('button', { name: 'New draft' }).click();
  await page.getByLabel('Draft title').fill('API note');
  await page.getByLabel('Draft text').fill('The API is REST.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/artifacts\//);
  const artifactId = page.url().split('/').pop() ?? '';
  psql(
    `UPDATE artifact_revision SET based_on_decision_revision_ids =
       ARRAY(SELECT r.id FROM decision_revision r JOIN decision d ON d.id = r.decision_id
             WHERE d.room_id = '${roomId}' AND d.key = 'api-style' AND r.rev_no = 1)
     WHERE artifact_id = '${artifactId}'`,
  );
  await page.getByLabel('Jira issue').fill('CKO-1');
  await page.getByRole('button', { name: 'Propose send' }).click();
  await expect(page.getByTestId('send-card')).toBeVisible();

  await page.goto(`/rooms/${roomId}?panel=decisions`);
  await page.getByRole('button', { name: 'Record decision' }).first().click();
  const again = page.getByRole('dialog', { name: 'Record decision' });
  await again.getByLabel('Decision key').fill('api-style');
  await again.getByLabel('Decision value').fill('GraphQL');
  await again.getByRole('button', { name: 'Propose decision' }).click();
  await page.getByTestId('decision-proposal').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByTestId('decision-head')).toContainText('v2');

  await page.goto(`/rooms/${roomId}/artifacts/${artifactId}`);
  await expect(page.getByTestId('stale-badge')).toContainText('Based on api-style v1');
  await expect(page.getByTestId('hold-row').first()).toContainText(
    'Stale: based on api-style v1, current v2',
  );

  // 3. Place a hold; the backup clear needs a reason and the card still needs its own approval.
  await page.getByRole('button', { name: 'Place hold' }).click();
  const place = page.getByRole('dialog', { name: 'Place hold' });
  await place.getByLabel('Reason').fill('check the numbers');
  await place.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByTestId('hold-row').filter({ hasText: 'Paused by' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear as backup…' }).click();
  const clear = page.getByRole('dialog', { name: 'Clear as backup…' });
  await expect(clear.getByRole('button', { name: 'Submit' })).toBeDisabled();
  await clear.getByLabel('Reason').fill('Reviewed by the backup');
  await clear.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByTestId('hold-row').filter({ hasText: 'Paused by' })).toHaveCount(0);
  await expect(page.getByTestId('send-card')).toHaveAttribute('data-state', 'proposed');
});
