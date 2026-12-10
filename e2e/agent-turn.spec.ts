import { expect, test } from '@playwright/test';

// Browser acceptance of one agent turn in the Home chat (R1: no @ needed). Needs the whole compose
// stack (ops/compose.local.yaml, plus ops/compose.fake-provider.yaml for the scripted provider) and a
// fresh admin invitation from the CLI:
//   KOINOS_E2E_AGENT_INVITE_URL  the link printed by `koinos invite-admin` (single use)
// Set KOINOS_E2E_URL=http://localhost:8080. With the fake provider the answer text is fixed; with a
// real provider set KOINOS_E2E_REAL_PROVIDER=1 and the text is only required to be non-empty.
// Skipped when the link is unset.
const inviteUrl = process.env.KOINOS_E2E_AGENT_INVITE_URL ?? '';
const real = process.env.KOINOS_E2E_REAL_PROVIDER === '1';
test.skip(!inviteUrl, 'KOINOS_E2E_AGENT_INVITE_URL is not set');

test('a Home message is answered by the personal agent, with its sources under "Why?"', async ({
  page,
}) => {
  test.setTimeout(150_000);
  await page.goto(inviteUrl);
  await page.getByLabel('Display name').fill('Agent Turn');
  await page.getByLabel(/Password/).fill('e2e-password-123');
  await page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(page).toHaveURL(/\/home$/);

  const send = async (text: string): Promise<void> => {
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  };

  await send('Please answer this question.');
  // The chip shows Queued or Answering… (the turn can be quick), then Answered.
  await expect(page.getByText(/Queued|Answering…|Answered/).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText('Answered', { exact: false }).first()).toBeVisible({
    timeout: 120_000,
  });
  // The answer is attached, written by an agent and labelled so.
  await expect(page.getByText('Agent', { exact: true }).first()).toBeVisible();
  if (!real) {
    await expect(page.getByText('Answer from the scripted G7 model.')).toBeVisible();
  }

  await page.getByText('Why?', { exact: true }).first().click();
  const why = page.getByRole('region', { name: 'Why this answer' });
  await expect(why).toBeVisible();
  await expect(why.getByText(/agent_definition|message|home/i).first()).toBeVisible();
});
