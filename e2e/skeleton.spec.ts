import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// Needs the whole stack up and a fresh admin invitation from the CLI (S0 acceptance):
//   KOINOS_E2E_INVITE_URL  the link printed by `koinos invite-admin` (http://localhost:5173/invite#...)
//   KOINOS_E2E_EMAIL       the `--email` that invitation was created for (invite-admin requires it)
// The skeleton is skipped when the link is unset, so `pnpm test:e2e` never fails on a bare checkout.
const inviteUrl = process.env.KOINOS_E2E_INVITE_URL;
const email = process.env.KOINOS_E2E_EMAIL ?? '';
const password = 'e2e-password-123';

test.skip(!inviteUrl || !email, 'KOINOS_E2E_INVITE_URL and KOINOS_E2E_EMAIL are not set');

const bodies = (page: Page) => page.getByTestId('message').locator('p');

test('one admin in two browsers sees both messages in server order within 3 s', async ({
  browser,
}) => {
  const a = await browser.newContext();
  const b = await browser.newContext();
  const pageA = await a.newPage();
  const pageB = await b.newPage();

  // Browser A: accept the invitation and land in Home.
  await pageA.goto(inviteUrl ?? '');
  // An invitation that carries an email shows it as text, with no Email input.
  await expect(pageA.getByText(`Account: ${email}`)).toBeVisible();
  await pageA.getByLabel(/Password/).fill(password);
  await pageA.getByRole('button', { name: 'Create account and join' }).click();
  await expect(pageA).toHaveURL(/\/home$/);

  // Browser B: sign in with the same account (a second auth session).
  await pageB.goto('/login');
  await pageB.getByLabel('Email').fill(email);
  await pageB.getByLabel('Password', { exact: true }).fill(password);
  await pageB.getByRole('button', { name: 'Sign in' }).click();
  await expect(pageB).toHaveURL(/\/home$/);

  const send = async (page: Page, text: string) => {
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  };

  await send(pageA, 'from A');
  await expect(bodies(pageB)).toHaveText(['from A'], { timeout: 3_000 });
  await send(pageB, 'from B');
  await expect(bodies(pageA)).toHaveText(['from A', 'from B'], { timeout: 3_000 });
  await expect(bodies(pageB)).toHaveText(['from A', 'from B']);

  await a.close();
  await b.close();
});
