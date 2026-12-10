import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

// Local only; needs the whole stack up, like decisions.spec.ts:
//   KOINOS_E2E_PLACES_INVITE_URL  a fresh `koinos invite-admin` link (single use)
//   KOINOS_E2E_PG_CONTAINER and KOINOS_E2E_PG_DB  a `docker exec ... psql` target for seeding
// No provider runs here. The engine (S12a) is proved in packages/core/src/judgments; this spec
// proves the screen. A shown judgment is seeded the way the engine writes it (one `judgment` row,
// state decided and shown, plus its `judgment.decided` event); dismissing goes through the real
// route. Skipped when the link is unset.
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

/** What the engine writes for a shown judgment: the row, then its event in the room's feed. */
function seedShown(
  roomId: string,
  op: 'conflict_warning' | 'decision_chip',
  subjectKind: 'message' | 'artifact_revision' | 'task',
  subjectId: string,
  label: string,
  refsSql: string,
): void {
  psql(
    `WITH r AS (UPDATE room SET last_seq = last_seq + 1 WHERE id = '${roomId}'
                RETURNING workspace_id, last_seq, lead_principal_id),
          j AS (INSERT INTO judgment (workspace_id, room_id, op, op_version, subject_kind, subject_id,
                  input_digest, model_route, state, output, confidence)
                SELECT workspace_id, '${roomId}', '${op}', 1, '${subjectKind}', '${subjectId}',
                  sha256(convert_to('${run}:${op}:${subjectId}', 'UTF8')), 'judgments.default', 'decided',
                  '{"shown": true}'::jsonb, 0.99 FROM r RETURNING id)
     INSERT INTO event (workspace_id, room_id, seq, kind, subject_kind, subject_id,
                        actor_principal_id, real_principal_id, payload)
     SELECT r.workspace_id, '${roomId}', r.last_seq, 'judgment.decided', 'judgment', j.id,
            r.lead_principal_id, r.lead_principal_id,
            jsonb_build_object('judgmentId', j.id, 'op', '${op}', 'subjectKind', '${subjectKind}',
              'subjectId', '${subjectId}', 'label', '${label}', 'p', 0.99, 'refs', ${refsSql})
     FROM r, j`,
  );
}

test('judgments: conflict note on a draft, Record? chip for the author, dismiss is room-wide', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto(inviteUrl);
  await page.getByLabel('Display name').fill(`Lead ${run}`);
  await page.getByLabel(/Password/).fill('e2e-password-123');
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

  await page.goto('/admin?tab=houses');
  await page.getByLabel('House name').fill(`Judgments ${run}`);
  await page.getByRole('button', { name: 'Create House' }).click();
  await page
    .getByTestId('admin-house')
    .getByRole('link', { name: `Judgments ${run}` })
    .click();
  await page.getByLabel('Room name').fill(`Room ${run}`);
  await page.getByRole('button', { name: 'Create room' }).click();
  const link = page
    .getByTestId('house-room')
    .getByRole('link', { name: `Room ${run}`, exact: true });
  await expect(link).toBeVisible();
  const roomId = ((await link.getAttribute('href')) ?? '').split('/').pop() ?? '';
  expect(roomId).not.toBe('');
  psql(`UPDATE room SET judgments_enabled = true WHERE id = '${roomId}'`);
  psql(
    `UPDATE room_member SET roles = ARRAY['editor','decision_authority']
     WHERE room_id = '${roomId}' AND principal_id = (SELECT lead_principal_id FROM room WHERE id = '${roomId}')`,
  );

  // A decision to conflict with: record and approve "retry-rule".
  await page.goto(`/rooms/${roomId}`);
  await page.getByRole('textbox', { name: 'Message' }).fill('Retries back off 10 s, max 5');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByRole('button', { name: 'Record decision' }).first().click();
  const first = page.getByRole('dialog', { name: 'Record decision' });
  await first.getByLabel('Decision key').fill('retry-rule');
  await first.getByRole('button', { name: 'Propose decision' }).click();
  await page.goto(`/rooms/${roomId}?panel=decisions`);
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByTestId('decision-head')).toContainText('v1');
  const refsSql = `jsonb_build_array(jsonb_build_object(
    'decisionId', (SELECT d.id FROM decision d WHERE d.room_id = '${roomId}' AND d.key = 'retry-rule'),
    'decisionRevisionId', (SELECT r.id FROM decision_revision r JOIN decision d ON d.id = r.decision_id
                           WHERE d.room_id = '${roomId}' AND d.key = 'retry-rule' AND r.rev_no = 1),
    'key', 'retry-rule', 'revNo', 1))`;

  // 1. A draft revision that conflicts: the note shows on the Draft screen, labelled Advisory.
  await page.goto(`/rooms/${roomId}?panel=drafts`);
  await page.getByLabel('Draft title').fill('Retry note');
  await page.getByLabel('Draft text').fill('Retries back off 30 s, max 3.');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/artifacts\//);
  const artifactId = page.url().split('/').pop() ?? '';
  const revisionId = psql(
    `SELECT r.id FROM artifact_revision r JOIN artifact a ON a.id = r.artifact_id AND a.head_rev_no = r.rev_no WHERE a.id = '${artifactId}'`,
  );
  seedShown(roomId, 'conflict_warning', 'artifact_revision', revisionId, 'conflicts', refsSql);
  const note = page.getByTestId('advisory-note');
  await expect(note).toContainText('Advisory · May conflict with retry-rule v1', {
    timeout: 15_000,
  });

  // Dismiss: gone here and in a second page of the same session (room-wide, ruling 7).
  const other = await context.newPage();
  await other.goto(`/rooms/${roomId}/artifacts/${artifactId}`);
  await expect(other.getByTestId('advisory-note')).toBeVisible({ timeout: 15_000 });
  await note.getByRole('button', { name: 'Dismiss' }).click();
  await expect(note).toHaveCount(0);
  await expect(other.getByTestId('advisory-note')).toHaveCount(0, { timeout: 15_000 });

  // 2. A decision-like message: "Record?" for the author, opening the prefilled dialog.
  await page.goto(`/rooms/${roomId}`);
  await page
    .getByRole('textbox', { name: 'Message' })
    .fill('We decided retries back off 30 s, max 3');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const messageId = psql(
    `SELECT id FROM message WHERE room_id = '${roomId}' ORDER BY seq DESC LIMIT 1`,
  );
  seedShown(roomId, 'decision_chip', 'message', messageId, 'decision', `'[]'::jsonb`);
  const chip = page.getByTestId('record-chip');
  await expect(chip).toContainText('Advisory', { timeout: 15_000 });
  await chip.getByRole('button', { name: 'Record?', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Record decision' });
  await expect(dialog.getByLabel('Decision value')).toHaveValue(
    'We decided retries back off 30 s, max 3',
  );

  // 3. No judgment (provider down writes none): a message shows, no chip, no console error.
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('textbox', { name: 'Message' }).fill('Plain follow-up about lunch');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const posted = page.getByTestId('message').filter({ hasText: 'Plain follow-up about lunch' });
  await expect(posted).toBeVisible();
  await expect(posted.getByTestId('record-chip')).toHaveCount(0);
  expect(errors).toEqual([]);
});
