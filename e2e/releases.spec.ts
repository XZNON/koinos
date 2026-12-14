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

// A UUID v7: the API requires this shape for a command key.
const key = (): string => {
  const hex = (n: number): string =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const ts = Date.now().toString(16).padStart(12, '0');
  return `${ts.slice(0, 8)}-${ts.slice(8)}-7${hex(3)}-a${hex(3)}-${hex(12)}`;
};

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

async function post(page: Page, path: string, data: unknown): Promise<void> {
  const res = await page.request.post(`/api/v1${path}`, {
    data,
    headers: { 'X-Koinos-Csrf': '1', Origin: 'http://localhost:8080' },
  });
  expect(res.ok(), `${path} -> ${res.status()} ${res.ok() ? '' : await res.text()}`).toBe(true);
}

test('releases: pending answer invisible, owner releases, label, clearance, source updated', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto(inviteUrl);
  await page.getByLabel('Display name').fill(`Asha ${run}`);
  await page.getByLabel(/Password/).fill('e2e-password-123');
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

  // A standalone workspace has no Jira connector, so setup goes through the CLI, as the demo seed
  // documents (apps/web README): the same `setupDemo` as the admin who just signed up.
  const workspaceId = psql(
    `SELECT workspace_id FROM principal WHERE display_name = 'Asha ${run}' LIMIT 1`,
  );
  const email = psql(
    `SELECT u.email FROM user_account u JOIN principal p ON p.user_account_id = u.id WHERE p.display_name = 'Asha ${run}'`,
  );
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

  // Proposing a send needs a live installation row, as in decisions.spec.ts.
  psql(
    `INSERT INTO forge_installation (installation_id, workspace_id, cloud_id, site_url, environment_id)
     VALUES ('inst-${run}', '${workspaceId}', 'cloud-${run}', 'https://${run}.atlassian.net', 'env-1') ON CONFLICT DO NOTHING`,
  );

  const roomId = (name: string): string =>
    psql(`SELECT id FROM room WHERE name = '${name}' ORDER BY created_at DESC LIMIT 1`);
  const frontend = roomId('Frontend');
  const backend = roomId('Backend');
  const ben = psql(
    `SELECT id FROM principal WHERE display_name = 'Ben' ORDER BY created_at DESC LIMIT 1`,
  );
  const retryV1 = psql(
    `SELECT r.id FROM decision_revision r JOIN decision d ON d.id = r.decision_id
     WHERE d.room_id = '${backend}' AND d.key = 'retry-rule' AND r.rev_no = 1`,
  );
  const actAs = (principalId: string | null) => post(page, '/demo/act-as', { principalId });

  // 1-2. The compose stack runs the real OpenCode binary, so the fake `[fake:ask=...]` and
  //      `[fake:report=...]` markers (worker integration tests, ask.int.test.ts) cannot script the
  //      ask and the Backend report here. The pending publication a report creates is seeded, with
  //      the same row shape as `core/releases/answer.ts`.
  const answer = `Retry at most 3 times (${run}).`;
  psql(
    `INSERT INTO publication (workspace_id, source_room_id, audience_room_id, body, cited_decision_revision_ids)
     SELECT workspace_id, '${backend}', '${frontend}', '${answer}', ARRAY['${retryV1}']::uuid[]
     FROM room WHERE id = '${backend}'`,
  );
  expect(psql(`SELECT state FROM publication WHERE source_room_id = '${backend}'`)).toBe('pending');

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
  // The released answer is compiled into the next Frontend run; "Why?" names its source room.
  await post(page, `/rooms/${frontend}/messages`, {
    commandKey: key(),
    body: 'Summarise what Backend told us.',
    addressedIds: [psql(`SELECT master_agent_id FROM room WHERE id = '${frontend}'`)],
  });
  const why = page.getByRole('region', { name: 'Why this answer' });
  await expect(async () => {
    await page.goto(`/rooms/${frontend}`);
    await page.getByText('Why?', { exact: true }).last().click();
    await expect(why).toContainText('released answer from Backend', { timeout: 3_000 });
  }).toPass({ timeout: 120_000 });

  // 6. A draft citing the answer: the send is held until the source's disclosure owner clears it.
  await page.goto(`/rooms/${frontend}?panel=drafts`);
  await page.getByRole('button', { name: 'New draft' }).click();
  await page.getByLabel('Draft title').fill('Retry note');
  await page.getByLabel('Draft text').fill('Retries are limited.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/artifacts\//);
  const draftUrl = page.url();
  const artifactId = draftUrl.split('/').pop() ?? '';
  const pubId = psql(`SELECT id FROM publication WHERE source_room_id = '${backend}'`);
  // Cite the answer through the API (a new draft revision), then reload so the Draft screen has it.
  await post(page, `/artifacts/${artifactId}/revisions`, {
    commandKey: key(),
    controlGeneration: Number(psql(`SELECT control_generation FROM room WHERE id = '${frontend}'`)),
    baseRevNo: 1,
    body: 'Retries are limited.',
    basedOnDecisionRevisionIds: [],
    citesPublicationIds: [pubId],
  });
  await page.reload();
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

  // 7. A second pending answer cites v1. The owner's panel is loaded, then v2 is approved and the
  //    panel cannot refresh: Release is refused with 409 `source_updated`, truthfully, and posts nothing.
  const pub2 = psql(
    `INSERT INTO publication (workspace_id, source_room_id, audience_room_id, body, cited_decision_revision_ids)
     SELECT workspace_id, '${backend}', '${frontend}', 'Second answer ${run}', ARRAY['${retryV1}']::uuid[]
     FROM room WHERE id = '${backend}' RETURNING id`,
  ).split('\n')[0];
  await actAs(ben);
  await page.goto(`/rooms/${backend}?panel=releases`);
  const second = page.getByTestId('release-row').filter({ hasText: `Second answer ${run}` });
  await expect(second.getByRole('button', { name: 'Release' })).toBeVisible();
  await page.route(/publications\?direction=outgoing/, (route) => route.abort());
  const v2 = psql(
    `SELECT r.id FROM decision_revision r JOIN decision d ON d.id = r.decision_id
     WHERE d.room_id = '${backend}' AND d.key = 'retry-rule' AND r.rev_no = 2`,
  );
  await post(page, `/decision-revisions/${v2}/approve`, {
    commandKey: key(),
    expectedHeadRevNo: 1,
  });
  await second.getByRole('button', { name: 'Release' }).click();
  await expect(page.getByRole('status')).toContainText('Source changed since this answer');
  expect(psql(`SELECT state FROM publication WHERE id = '${pub2}'`)).toBe('pending');
  expect(psql(`SELECT count(*) FROM message WHERE publication_id = '${pub2}'`)).toBe('0');
  await page.unroute(/publications\?direction=outgoing/);
  await page.goto(`/rooms/${backend}?panel=decisions`);
  await expect(page.getByTestId('decision-head')).toContainText('v2');

  // The first answer, already released on v1, now reads "Source updated".
  await actAs(null);
  await page.goto(`/rooms/${frontend}`);
  await expect(page.getByTestId('release-label').first()).toContainText(
    'Source updated · re-release pending',
  );
});
