import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';

// Local only; needs the whole stack up, with the real engine path and no real provider:
//   web and worker started with KOINOS_MODELS_CONFIG=config/models.fake.yaml,
//     KOINOS_FAKE_PROVIDER_URL=http://127.0.0.1:4010/v1 and KOINOS_FAKE_PROVIDER2_URL=http://127.0.0.1:4011/v1
//     (plus the two *_KEY variables), the same KOINOS_SERVICE_TOKEN in both, and the worker's
//     KOINOS_INTERNAL_URL pointing at web;
//   `tsx --conditions=source packages/testkit/src/fake-systemone-bin.ts` (primary 4010, fallback 4011,
//     control 4012): a question about text containing "conflicting" is answered `conflicts`, a message
//     starting "We decided" is answered `decision`, both at P 0.97;
//   KOINOS_E2E_PLACES_INVITE_URL and KOINOS_E2E_PLACES_INVITE_URL2  two fresh `koinos invite-admin` links;
//   KOINOS_E2E_PG_CONTAINER and KOINOS_E2E_PG_DB  a `docker exec ... psql` target for seeding.
// Every judgment here goes through the real path: post or save, `judgment.evaluate` in the worker, the
// gateway's /gateway/v1/systemone route, the fake providers, the event, the screen. Skipped when unset.
const inviteUrl = process.env.KOINOS_E2E_PLACES_INVITE_URL ?? '';
const inviteUrl2 = process.env.KOINOS_E2E_PLACES_INVITE_URL2 ?? '';
const pgContainer = process.env.KOINOS_E2E_PG_CONTAINER ?? '';
const pgDb = process.env.KOINOS_E2E_PG_DB ?? '';
const control = process.env.KOINOS_E2E_FAKE_CONTROL_URL ?? 'http://127.0.0.1:4012';

test.skip(
  !inviteUrl || !inviteUrl2 || !pgContainer || !pgDb,
  'the e2e invite links and Postgres target are not set',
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

async function join(page: Page, url: string, name: string): Promise<void> {
  await page.goto(url);
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel(/Password/).fill('e2e-password-123');
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);
}

const send = async (page: Page, text: string): Promise<void> => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
};

test('judgments end to end: conflict note, Record? chip, room-wide dismiss, provider down', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const errors: string[] = [];
  a.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await join(a, inviteUrl, `Lead ${run}`);
  await join(b, inviteUrl2, `Peer ${run}`);

  await a.goto('/admin?tab=houses');
  await a.getByLabel('House name').fill(`Judgments ${run}`);
  await a.getByRole('button', { name: 'Create House' }).click();
  await a
    .getByTestId('admin-house')
    .getByRole('link', { name: `Judgments ${run}` })
    .click();
  await a.getByLabel('Room name').fill(`Room ${run}`);
  await a.getByRole('button', { name: 'Create room' }).click();
  const link = a.getByTestId('house-room').getByRole('link', { name: `Room ${run}`, exact: true });
  await expect(link).toBeVisible();
  const roomId = ((await link.getAttribute('href')) ?? '').split('/').pop() ?? '';
  expect(roomId).not.toBe('');
  psql(`UPDATE room SET judgments_enabled = true WHERE id = '${roomId}'`);
  psql(
    `UPDATE room_member SET roles = ARRAY['editor','decision_authority']
     WHERE room_id = '${roomId}' AND principal_id = (SELECT lead_principal_id FROM room WHERE id = '${roomId}')`,
  );
  // The peer reads the room as a plain member (no roles).
  psql(
    `INSERT INTO room_member (workspace_id, room_id, principal_id, access, roles, added_by)
     SELECT r.workspace_id, r.id, p.id, 'direct', '{}', r.lead_principal_id
     FROM room r, principal p WHERE r.id = '${roomId}' AND p.workspace_id = r.workspace_id
       AND p.display_name = 'Peer ${run}'`,
  );

  // A decision to conflict with: record and approve "retry-rule".
  await a.goto(`/rooms/${roomId}`);
  await send(a, 'Retries back off 10 s, max 5 for every call');
  await a.getByRole('button', { name: 'Record decision' }).first().click();
  const first = a.getByRole('dialog', { name: 'Record decision' });
  await first.getByLabel('Decision key').fill('retry-rule');
  await first.getByRole('button', { name: 'Propose decision' }).click();
  await a.goto(`/rooms/${roomId}?panel=decisions`);
  await a.getByRole('button', { name: 'Approve' }).click();
  await expect(a.getByTestId('decision-head')).toContainText('v1');

  // 1. A draft that conflicts: the worker evaluates it and the note shows on the Draft screen.
  await a.goto(`/rooms/${roomId}?panel=drafts`);
  await a.getByRole('button', { name: 'New draft' }).click();
  await a.getByLabel('Draft title').fill('Retry note');
  await a.getByLabel('Draft text').fill('Retries back off 30 s, max 3: conflicting with the plan.');
  await a.getByRole('button', { name: 'Create draft' }).click();
  await expect(a).toHaveURL(/\/artifacts\//);
  const draftUrl = a.url();
  await expect(a.getByTestId('advisory-note')).toContainText(
    'Advisory · May conflict with retry-rule v1',
    { timeout: 60_000 },
  );

  // 2. Dismiss is room-wide: the peer sees it, dismisses it, and the author's view hides it.
  await b.goto(draftUrl);
  const peerNote = b.getByTestId('advisory-note');
  await expect(peerNote).toBeVisible({ timeout: 20_000 });
  await peerNote.getByRole('button', { name: 'Dismiss' }).click();
  await expect(peerNote).toHaveCount(0);
  await expect(a.getByTestId('advisory-note')).toHaveCount(0, { timeout: 20_000 });

  // 2b. An agent's answer attached under its question carries the note too. The answer is inserted
  // the way the bridge writes it (message, event, reply_to_id) and the judgment job is enqueued as the
  // feed trigger would; the worker then runs the real evaluation.
  const agentText =
    'Retries back off 30 s, max 3: conflicting with the plan, answered by the agent.';
  psql(
    `WITH p AS (INSERT INTO principal (workspace_id, kind, display_name)
                SELECT workspace_id, 'agent', 'Planner ${run}' FROM room WHERE id = '${roomId}' RETURNING id, workspace_id),
          r AS (UPDATE room SET last_seq = last_seq + 1 WHERE id = '${roomId}' RETURNING last_seq),
          m AS (INSERT INTO message (workspace_id, room_id, seq, author_principal_id, real_principal_id, reply_to_id, body)
                SELECT p.workspace_id, '${roomId}', r.last_seq, p.id, p.id,
                       (SELECT id FROM message WHERE room_id = '${roomId}' AND body LIKE 'Retries back off 10 s%' LIMIT 1),
                       '${agentText}' FROM p, r RETURNING id, workspace_id, seq, author_principal_id),
          e AS (INSERT INTO event (workspace_id, room_id, seq, kind, subject_kind, subject_id, actor_principal_id, real_principal_id)
                SELECT workspace_id, '${roomId}', seq, 'message.created', 'message', id, author_principal_id, author_principal_id FROM m)
     INSERT INTO job (workspace_id, lane, kind, payload, dedupe_key, max_attempts)
     SELECT workspace_id, 'worker', 'judgment.evaluate',
            jsonb_build_object('op', 'conflict_warning', 'subjectKind', 'message', 'subjectId', id),
            'judgment:conflict_warning:' || id || ':1', 1 FROM m`,
  );
  await a.goto(`/rooms/${roomId}`);
  const answer = a.getByTestId('answer').filter({ hasText: agentText });
  await expect(answer).toBeVisible();
  await expect(answer.getByText('Agent', { exact: true })).toBeVisible();
  await expect(answer.getByTestId('advisory-note')).toContainText(
    'Advisory · May conflict with retry-rule v1',
    { timeout: 60_000 },
  );

  // 3. A decision-like message: "Record?" for the author only, opening the prefilled dialog.
  await a.goto(`/rooms/${roomId}`);
  await send(a, 'We decided retries back off 30 s, max 3');
  const chip = a.getByTestId('record-chip');
  await expect(chip).toContainText('Advisory', { timeout: 60_000 });
  await b.goto(`/rooms/${roomId}`);
  await expect(b.getByText('We decided retries back off 30 s, max 3')).toBeVisible();
  await expect(b.getByTestId('record-chip')).toHaveCount(0);
  await chip.getByRole('button', { name: 'Record?', exact: true }).click();
  const dialog = a.getByRole('dialog', { name: 'Record decision' });
  await expect(dialog.getByLabel('Decision value')).toHaveValue(
    'We decided retries back off 30 s, max 3',
  );
  await dialog.getByRole('button', { name: 'Close' }).click();

  // 4. Provider down (both fakes answer 503): the message posts, the judgment is abstained, no chip.
  await fetch(`${control}/fail?status=503`);
  try {
    await send(a, 'We decided to ship on Friday no matter what');
    const posted = a
      .getByTestId('message')
      .filter({ hasText: 'We decided to ship on Friday no matter what' });
    await expect(posted).toBeVisible();
    await expect
      .poll(
        () =>
          psql(
            `SELECT j.state FROM judgment j JOIN message m ON m.id = j.subject_id
             WHERE m.room_id = '${roomId}' AND m.body LIKE 'We decided to ship%'`,
          ),
        { timeout: 60_000 },
      )
      .toBe('abstained');
    await expect(posted.getByTestId('record-chip')).toHaveCount(0);
  } finally {
    await fetch(`${control}/fail?status=0`);
  }
  expect(errors).toEqual([]);
});
