import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';

// Local only; needs the compose stack with the fake provider and demo mode, like decisions.spec.ts:
//   docker compose -f ops/compose.yaml -f ops/compose.local.yaml -f ops/compose.fake-provider.yaml up -d --build
//   with KOINOS_DEMO_MODE_ALLOWED=true on web
//   KOINOS_E2E_PLACES_INVITE_URL  a fresh `koinos invite-admin` link (single use)
//   KOINOS_E2E_PG_CONTAINER and KOINOS_E2E_PG_DB  a `docker exec ... psql` target for seeding
// Set KOINOS_E2E_URL=http://localhost:8080. The demo seed (`/demo/setup`) gives Asha (the caller),
// Ben (disclosure owner of Backend) and the Frontend and Backend masters. Skipped when unset.
const inviteUrl = process.env.KOINOS_E2E_PLACES_INVITE_URL ?? '';
const pgContainer = process.env.KOINOS_E2E_PG_CONTAINER ?? '';
const pgDb = process.env.KOINOS_E2E_PG_DB ?? '';

test.skip(
  !inviteUrl || !pgContainer || !pgDb,
  'the e2e invite link and Postgres target are not set',
);

const run = Date.now().toString(36);
const key = (): string => `e2e-${run}-${Math.random().toString(36).slice(2)}`;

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

async function post(page: Page, path: string, data: unknown): Promise<void> {
  const res = await page.request.post(path, { data });
  expect(res.ok(), `${path} -> ${res.status()}`).toBe(true);
}

test('releases: ask, pending answer invisible, owner releases, label and Why?, clearance, source updated', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto(inviteUrl);
  await page.getByLabel('Display name').fill(`Asha ${run}`);
  await page.getByLabel(/Password/).fill('e2e-password-123');
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

  psql(
    `INSERT INTO forge_installation (installation_id, workspace_id, cloud_id, site_url, environment_id)
     SELECT 'inst-${run}', id, 'cloud-${run}', 'https://${run}.atlassian.net', 'env-1' FROM workspace LIMIT 1 ON CONFLICT DO NOTHING`,
  );
  await post(page, '/demo/setup', { commandKey: key(), issueKey: 'CKO-1' });

  const roomId = (name: string): string =>
    psql(`SELECT id FROM room WHERE name = '${name}' ORDER BY created_at DESC LIMIT 1`);
  const frontend = roomId('Frontend');
  const backend = roomId('Backend');
  const masterOf = (room: string): string =>
    psql(
      `SELECT a.principal_id FROM room r JOIN agent_definition a ON a.id = r.master_agent_id WHERE r.id = '${room}'`,
    );
  const ben = psql(
    `SELECT id FROM principal WHERE display_name = 'Ben' ORDER BY created_at DESC LIMIT 1`,
  );
  const retryV1 = psql(
    `SELECT r.id FROM decision_revision r JOIN decision d ON d.id = r.decision_id
     WHERE d.room_id = '${backend}' AND d.key = 'retry-rule' AND r.rev_no = 1`,
  );
  const actAs = (principalId: string | null) => post(page, '/demo/act-as', { principalId });

  // 1. Asha asks the Frontend master to ask Backend. The question carries the Backend master's report
  //    marker; its closing brace is escaped so the ask marker's own pattern does not end early.
  const answer = `Retry at most 3 times (${run}).`;
  const report = JSON.stringify({
    summary: 'Answered',
    answer,
    cited_decision_revision_ids: [retryV1],
  }).replace(/\}$/, '\\u007d');
  const question = `How many retries? [fake:report=${report}]`;
  const ask = JSON.stringify({ room_id: backend, question }).replace(/\\\\u007d/g, '\\u007d');
  await post(page, `/rooms/${frontend}/messages`, {
    commandKey: key(),
    body: `Please ask Backend. [fake:ask=${ask}]`,
    addressedIds: [masterOf(frontend)],
  });

  // 2. The Backend master reports: a pending publication appears.
  await expect
    .poll(() => psql(`SELECT state FROM publication WHERE source_room_id = '${backend}'`), {
      timeout: 120_000,
    })
    .toBe('pending');

  // 3. The Frontend room shows nothing of it.
  await page.goto(`/rooms/${frontend}`);
  await expect(page.getByText(answer)).toHaveCount(0);
  await expect(page.getByTestId('release-label')).toHaveCount(0);

  // 4. The disclosure owner opens Backend releases and releases the exact text.
  await actAs(ben);
  await page.goto(`/rooms/${backend}?panel=releases`);
  const row = page.getByTestId('release-row');
  await expect(row).toContainText('Pending release');
  await expect(row.getByTestId('release-body')).toHaveText(answer);
  await expect(row).toContainText('retry-rule v1');
  await row.getByRole('button', { name: 'Release' }).click();
  await expect(page.getByTestId('release-status')).toHaveText('Released');

  // 5. Frontend shows the attribution, and Why? lists the publication on the asker's next reply.
  await actAs(null);
  await page.goto(`/rooms/${frontend}`);
  await expect(page.getByTestId('release-label')).toContainText('Released from Backend by Ben');
  await expect(page.getByText(answer)).toBeVisible();
  await page.getByText('Why?', { exact: true }).last().click();
  await expect(page.getByRole('region', { name: 'Why this answer' })).toContainText(
    'released answer from Backend',
    { timeout: 120_000 },
  );

  // 6. A draft citing the answer: the send is held until the source's disclosure owner clears it.
  await page.goto(`/rooms/${frontend}?panel=drafts`);
  await page.getByLabel('Draft title').fill('Retry note');
  await page.getByLabel('Draft text').fill('Retries are limited.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/artifacts\//);
  const draftUrl = page.url();
  const artifactId = draftUrl.split('/').pop() ?? '';
  const pubId = psql(`SELECT id FROM publication WHERE source_room_id = '${backend}'`);
  psql(
    `UPDATE artifact_revision SET cites_publication_ids = ARRAY['${pubId}']::uuid[] WHERE artifact_id = '${artifactId}'`,
  );
  await page.getByLabel('Jira issue').fill('CKO-1');
  await page.getByRole('button', { name: 'Propose send' }).click();
  const clearance = page
    .getByTestId('hold-row')
    .filter({ hasText: 'Guest clearance needed from Backend' });
  await expect(clearance).toBeVisible();
  await expect(clearance.getByRole('button', { name: 'Grant clearance' })).toHaveCount(0);

  await actAs(ben);
  await page.goto(draftUrl);
  await page.getByRole('button', { name: 'Grant clearance' }).click();
  await expect(page.getByTestId('hold-row').filter({ hasText: 'Guest clearance' })).toHaveCount(0);
  await actAs(null);
  await page.goto(draftUrl);
  await expect(page.getByTestId('send-card')).toHaveAttribute('data-state', 'proposed');
  await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible();

  // 7. Approving v2 of the cited decision marks the answer "Source updated".
  await actAs(ben);
  await page.goto(`/rooms/${backend}?panel=decisions`);
  await page.getByTestId('decision-proposal').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByTestId('decision-head')).toContainText('v2');
  await actAs(null);
  await page.goto(`/rooms/${frontend}`);
  await expect(page.getByTestId('release-label')).toContainText(
    'Source updated · re-release pending',
  );
});
