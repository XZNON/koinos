import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';

// Needs the whole stack up and a fresh admin invitation from the CLI (see skeleton.spec.ts):
//   KOINOS_E2E_PLACES_INVITE_URL  the link printed by `koinos invite-admin` (single use)
//   KOINOS_E2E_PLACES_EMAIL       the `--email` that invitation was created for
// The inbox step also needs a way to insert disposable notifications into the test database:
//   KOINOS_E2E_PG_CONTAINER and KOINOS_E2E_PG_DB  (a `docker exec ... psql` target; local only)
// Everything else goes through the UI. Skipped when the link is unset.
const inviteUrl = process.env.KOINOS_E2E_PLACES_INVITE_URL ?? '';
const adminEmail = process.env.KOINOS_E2E_PLACES_EMAIL ?? '';
const pgContainer = process.env.KOINOS_E2E_PG_CONTAINER ?? '';
const pgDb = process.env.KOINOS_E2E_PG_DB ?? '';

test.skip(!inviteUrl || !adminEmail, 'KOINOS_E2E_PLACES_INVITE_URL and _EMAIL are not set');

const run = Date.now().toString(36);
const password = 'e2e-password-123';
const newPassword = 'e2e-new-password-456';

async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

async function acceptInvite(page: Page, link: string, displayName: string, pass = password) {
  await page.goto(link);
  await page.getByLabel('Display name').fill(displayName);
  await page.getByLabel(/Password/).fill(pass);
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);
}

/** Creates an invitation on the House page and returns the one-time link. */
async function inviteToHouse(admin: Page, houseUrl: string, email: string, level: string) {
  await admin.goto(houseUrl);
  await admin.getByLabel('Invite by email').fill(email);
  await admin.getByLabel('Grant level').selectOption(level);
  await admin.getByRole('button', { name: 'Create invitation' }).click();
  const link = await admin.getByLabel('One-time link').inputValue();
  await admin.getByRole('button', { name: 'Close' }).click();
  await expect(admin.getByLabel('One-time link')).toHaveCount(0);
  return link;
}

async function createRoom(admin: Page, houseUrl: string, name: string, isPrivate: boolean) {
  await admin.goto(houseUrl);
  await admin.getByLabel('Room name').fill(name);
  if (isPrivate) await admin.getByLabel('Private room').check();
  await admin.getByRole('button', { name: 'Create room' }).click();
  const link = admin.getByTestId('house-room').getByRole('link', { name, exact: true });
  await expect(link).toBeVisible();
  return (await link.getAttribute('href')) ?? '';
}

function psql(sql: string) {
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

test('places and people: grants, rooms, removal, inbox order, reset link', async ({ browser }) => {
  test.setTimeout(180_000);
  const houseName = `House ${run}`;
  const fullName = `Full ${run}`;
  const explicitName = `Explicit ${run}`;
  const admin = await newPage(browser);
  await acceptInvite(admin, inviteUrl, `Admin ${run}`);

  // 1. The admin creates a House and invites a full-grant and an explicit member.
  await admin.goto('/admin?tab=houses');
  await admin.getByLabel('House name').fill(houseName);
  await admin.getByRole('button', { name: 'Create House' }).click();
  await admin.getByTestId('admin-house').getByRole('link', { name: houseName }).click();
  await expect(admin.getByRole('heading', { name: houseName })).toBeVisible();
  const houseUrl = new URL(admin.url()).pathname;

  const fullEmail = `full-${run}@example.com`;
  const explicitEmail = `explicit-${run}@example.com`;
  const fullLink = await inviteToHouse(admin, houseUrl, fullEmail, 'full');
  const explicitLink = await inviteToHouse(admin, houseUrl, explicitEmail, 'explicit');

  // 2. Second and third contexts accept.
  const full = await newPage(browser);
  const explicit = await newPage(browser);
  await acceptInvite(full, fullLink, fullName);
  await acceptInvite(explicit, explicitLink, explicitName);

  // 3. A room created later shows in the full-grant member's nav within one poll, not the explicit one's.
  const roomHref = await createRoom(admin, houseUrl, `Later ${run}`, false);
  await expect(
    full.getByRole('navigation').getByRole('link', { name: `Later ${run}` }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(
    explicit.getByRole('navigation').getByRole('link', { name: `Later ${run}` }),
  ).toHaveCount(0);
  await explicit.goto(roomHref);
  await expect(explicit.getByText('Not found or no access')).toBeVisible();

  // 4. A private room's URL shows "Not found or no access" to a member without a row.
  const privateHref = await createRoom(admin, houseUrl, `Secret ${run}`, true);
  await full.goto(privateHref);
  await expect(full.getByText('Not found or no access')).toBeVisible();
  await expect(full.getByRole('link', { name: `Secret ${run}` })).toHaveCount(0);

  // 5. The lead adds the explicit member, then removes them while they have the room open.
  await admin.goto(`${roomHref}?panel=members`);
  await admin.getByLabel('Add member').selectOption({ label: explicitName });
  await admin.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(admin.getByTestId('member-row').filter({ hasText: explicitName })).toBeVisible();
  await expect(admin.getByTestId('member-row').filter({ hasText: fullName })).toContainText(
    'via House',
  );
  await explicit.goto(roomHref);
  await expect(explicit.getByRole('heading', { name: `Later ${run}` })).toBeVisible();
  await admin.getByRole('button', { name: `Remove ${explicitName}` }).click();
  await expect(explicit.getByText('You no longer have access to this room')).toBeVisible({
    timeout: 10_000,
  });

  // The audit panel lists the membership events with their actor.
  await admin.goto(`${roomHref}?panel=audit`);
  await expect(
    admin.getByTestId('audit-row').filter({ hasText: 'room_member.removed' }),
  ).toBeVisible();

  // 6. Inbox: P0 first. Disposable notifications go in through SQL (local only).
  if (pgContainer && pgDb) {
    for (const [priority, key] of [
      [2, 'a'],
      [0, 'b'],
      [1, 'c'],
    ] as const) {
      psql(
        `insert into notification (workspace_id, principal_id, priority, kind, subject_kind, subject_id, dedupe_key) ` +
          `select workspace_id, id, ${priority}, 'e2e', 'task', gen_random_uuid(), 'e2e-${run}-${key}' ` +
          `from principal where display_name = '${fullName}'`,
      );
    }
    await full.goto('/inbox');
    await expect(full.getByTestId('inbox-item')).toHaveCount(3, { timeout: 15_000 });
    const items = full.getByTestId('inbox-item');
    const order = await Promise.all(
      [0, 1, 2].map((i) => items.nth(i).getAttribute('data-priority')),
    );
    expect(order).toEqual(['0', '1', '2']);
    await expect(full.getByTestId('bell-p0')).toBeVisible({ timeout: 15_000 });
  }

  // 7. A reset link works once.
  await admin.goto('/admin?tab=people');
  await admin.getByLabel('Reset password for').selectOption({ label: fullName });
  await admin.getByRole('button', { name: 'Create reset link' }).click();
  const resetLink = await admin.getByLabel('One-time link').inputValue();
  const fresh = await newPage(browser);
  await fresh.goto(resetLink);
  await fresh.getByLabel(/New password/).fill(newPassword);
  await fresh.getByRole('button', { name: 'Set password' }).click();
  await expect(fresh).toHaveURL(/\/home$/);
  const again = await newPage(browser);
  await again.goto(resetLink);
  await again.getByLabel(/New password/).fill(newPassword);
  await again.getByRole('button', { name: 'Set password' }).click();
  await expect(again.getByRole('alert')).toContainText('invalid, used or expired');
  // Sign-in with the new password is covered by the server's reset-link integration test; a
  // second sign-in here would only trip the auth rate limit.
});
