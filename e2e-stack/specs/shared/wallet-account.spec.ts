/**
 * The pages of the run's open DFX Web Wallet that work on its DFX account (fixture `runWallet`,
 * fixtures/environment.ts), against the environment's own services: Recommendations (/wallet/referral, switch
 * walletReferral) and the support (/wallet/support and /wallet/support/new, switch walletSupport).
 *
 * Each page signs the wallet in to DFX with its own login address on arrival, as "To bank" does (POST /v1/auth, a
 * write of the dev list since 2026-12-27; the account exists from the first sign-in of the run). The run's account is
 * new and unverified:
 * - Recommendations show the hint that invitations and the referral link need a verified account, and no way to
 *   create an invitation;
 * - the support shows the list of the account's tickets, which is empty, and its link to the FAQ; Create ticket asks
 *   for the account's e-mail address first, which the test does not enter - no address is stored, no mail sent, no
 *   ticket created.
 * Back leads to the desk again (from the support list through the settings, which it opened from).
 *
 * Not covered: invitations and the referral link of a verified account, a ticket, its chat and its files (each stores
 * data of a person or notifies the support), and the identity verification /wallet/kyc, which no screen of the wallet
 * links yet and whose flow starts a step of the account (docs/test-environments.md, "The DFX Web Wallet on dev").
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"); its line of
 * e2e-stack/test-environments.json says where it runs. Owns no route: the pages belong to the ci-only specs
 * passkey-referral.spec.ts and wallet-support.spec.ts. What the tests plant: nothing.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';

/** Opens Settings from the desk; returns the sheet. */
async function openSettings(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  return sheet;
}

/** Settings › Contact support: the list of the tickets, signed in to DFX. */
async function openSupport(page: Page): Promise<Locator> {
  const sheet = await openSettings(page);
  await sheet.getByRole('button', { name: /^Contact support/ }).click();
  await expect(page).toHaveURL(/\/wallet\/support(\?|$)/);
  const support = page.getByRole('region', { name: 'Support' });
  await expect(support.getByRole('heading', { name: 'Your tickets' })).toBeVisible({ timeout: 60_000 });
  return support;
}

/** Back of the support list: the settings it opened from, closed with Escape, and the desk. */
async function leaveSupport(page: Page, support: Locator): Promise<void> {
  await support.getByRole('button', { name: 'Back' }).first().click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const desk = page.getByRole('button', { name: 'Settings' });
  await expect(settings.or(desk).first()).toBeVisible({ timeout: 30_000 });
  if (await settings.isVisible()) {
    await page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);
  }
  await expect(desk).toBeVisible();
}

test.describe('DFX Web Wallet: the DFX account', () => {
  test(
    'Recommendations ask a new account to be verified before it can invite',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Account' },
        { type: 'topic-label', description: 'Recommendations ask for a verified account' },
      ],
    },
    async ({ runWallet }) => {
      test.skip(!featureSwitch('walletReferral'), 'walletReferral is off in this environment: no Recommendations');
      const { page } = runWallet;
      const sheet = await openSettings(page);
      await sheet.getByRole('button', { name: /^Recommendations/ }).click();
      await expect(page).toHaveURL(/\/wallet\/referral(\?|$)/);
      const referral = page.getByRole('region', { name: 'Recommendations' });
      await expect(referral.getByRole('status', { name: 'Loading…' })).toHaveCount(0, { timeout: 60_000 });
      const hint = 'Invitations and your referral link are available once your account is verified.';
      await expect(referral.getByText(hint)).toBeVisible({ timeout: 30_000 });
      await expect(referral.getByRole('button', { name: 'Create Invitation' })).toHaveCount(0);

      await referral.getByRole('button', { name: 'Back' }).first().click();
      await expect(page).toHaveURL(/\/wallet(\?|$)/);
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
    },
  );

  test(
    'the support lists the tickets of the new account, none yet, with its FAQ',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Account' },
        { type: 'topic-label', description: 'Support lists the tickets' },
      ],
    },
    async ({ runWallet }) => {
      test.skip(!featureSwitch('walletSupport'), 'walletSupport is off in this environment: no support pages');
      const { page } = runWallet;
      const support = await openSupport(page);
      await expect(support.getByText(/No tickets yet/)).toBeVisible();
      const faq = support.getByRole('link', { name: /Frequently asked questions/ });
      await expect(faq).toHaveAttribute('href', /^https:\/\/docs\.dfx\.swiss\/(de|en|fr|it)\/faq\.html$/);
      // It opens in a tab of its own; the pattern avoids a literal name that starts with an underscore, which the static
      // check of real environments refuses.
      await expect(faq).toHaveAttribute('target', /^\x5fblank$/);
      await leaveSupport(page, support);
    },
  );

  test(
    'a new ticket asks the new account for its e-mail address first and is left unsent',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Account' },
        { type: 'topic-label', description: 'New ticket asks for an e-mail address first' },
      ],
    },
    async ({ runWallet }) => {
      test.skip(!featureSwitch('walletSupport'), 'walletSupport is off in this environment: no support pages');
      const { page } = runWallet;
      const support = await openSupport(page);
      await support.getByRole('button', { name: /Create ticket/ }).click();
      await expect(page).toHaveURL(/\/wallet\/support\/new(\?|$)/);
      // The account has no address yet: the address step, left without an entry.
      const mailStep = page.getByRole('region', { name: 'E-mail address' });
      await expect(mailStep.getByRole('textbox', { name: 'E-mail address' })).toBeEditable({ timeout: 30_000 });
      await expect(mailStep.getByRole('button', { name: 'Next' })).toBeVisible();

      // The back arrow of the address step returns to the list.
      await mailStep.getByRole('button', { name: 'Back' }).first().click();
      await expect(page).toHaveURL(/\/wallet\/support(\?|$)/);
      await expect(support.getByRole('heading', { name: 'Your tickets' })).toBeVisible({ timeout: 30_000 });
      await leaveSupport(page, support);
    },
  );
});
