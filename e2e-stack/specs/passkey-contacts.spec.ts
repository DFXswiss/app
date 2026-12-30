/**
 * The contact book of the DFX Web Wallet (/wallet/contacts) against the real wallet-api, for an account with a PRF
 * passkey and for a password account: the contact book needs no key of the wallet, so both have it alike.
 *
 * wallet-api names the contact book in `features.contacts` of GET /v1/wallet/config, and the app follows that answer
 * (CONTRIBUTING.md, "No app pull request waits for the backend"). The first case runs in either position and proves the
 * one it finds: without the signal the wallet keeps its disabled entries, has no row in the settings, leads
 * /wallet/contacts to the desk and asks for no contact route; with it the entries lead to the list. The second case
 * needs the routes, so it is skipped with its reason while wallet-api does not name them: a contact is added, chosen,
 * checked like a pasted address (POST /v1/wallet/destination), prepared for the review with its name beside its address,
 * changed and deleted.
 *
 * The cases run on the isolated loc build on http://localhost:3005 (BitcoinRegtest) against wallet-api of DEV's profile
 * (fixtures/passkey-send-flow.ts), whose contact is an address of the regtest chain.
 *
 * Owns no route: /wallet/contacts is claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  createWallet,
  ENV,
  fillAmount,
  fundedWallet,
  outbox,
  passwordWalletOn,
  preparedReview,
  recordRequests,
} from './fixtures/passkey-send-flow';
import {
  chooseDeskAction,
  expectDesk,
  expectNoSettingsEntry,
  glassOn,
  sendAmountStep,
  sendContinue,
  walletPage,
} from './fixtures/passkey-wallet';
import { receiverAddress } from './fixtures/regtest';
import { setWalletApiReachable, walletApiFeature, walletDb } from './fixtures/wallet-api';

/** The position of wallet-api's signal, recorded on the case as the switch report of the harness reads it. */
async function contactsOn(): Promise<boolean> {
  const on = await walletApiFeature('contacts', ENV);
  test.info().annotations.push({ type: 'switch', description: `wallet-api:contacts=${on ? 'on' : 'off'}` });
  return on;
}

/** Follows a link inside the running app, so the open wallet stays open. */
async function openInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/** The entry of the contact book on the way to a payment: in the selection behind Send, or the tile of the send page. */
async function contactEntry(page: Page): Promise<Locator> {
  if (!glassOn()) {
    await chooseDeskAction(page, 'Send');
    return walletPage(page, 'Send').getByRole('button', { name: 'Contacts', exact: true });
  }
  // The welcome view of an empty wallet offers no Send, so its selection opens by its address.
  await openInApp(page, '/wallet/send/choice');
  return walletPage(page, 'Send').getByRole('button', { name: /^Send to a contact/ });
}

type StoredContact = { name: string; address: string; kind: string; network: string };

/** The contacts wallet-api keeps for the account, one row per address. */
function storedContacts(accountId: string): Promise<StoredContact[]> {
  return walletDb<StoredContact>(
    `SELECT c.name, a.address, a.kind, a.network
       FROM wallet_contact c
       JOIN wallet_contact_address a ON a.wallet_account_id = c.wallet_account_id AND a.contact_id = c.id
      WHERE c.wallet_account_id = $1 ORDER BY c.name, a.position`,
    [accountId],
    ENV,
  );
}

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] }, locale: 'en-US', actionTimeout: 60_000 });

test.describe('Passkey wallet: the contact book with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  for (const kind of ['prf', 'password'] as const) {
    test(`${kind} account: the contact book is there exactly while wallet-api names it`, async ({ page }) => {
      test.setTimeout(240_000);
      if (kind === 'password' && !(await passwordWalletOn(page, `E2E contacts ${kind}`))) return;
      const on = await contactsOn();
      const requests = recordRequests(page, ['/v1/wallet/contacts']);
      await createWallet(page, `E2E contacts ${kind}`, kind);

      if (on) {
        await page.getByRole('button', { name: 'Settings' }).click();
        await page
          .getByRole('dialog', { name: 'Settings' })
          .getByRole('button', { name: /^Contacts/ })
          .click();
        await expect(walletPage(page, 'Contacts').getByTestId('passkey-contacts-empty')).toBeVisible();
        await openInApp(page, '/wallet');
        await expectDesk(page);
        const entry = await contactEntry(page);
        await expect(entry).toBeEnabled();
        await entry.click();
        await expect(walletPage(page, 'Contacts').getByTestId('passkey-contacts-empty')).toBeVisible();
        expect(new Set(requests)).toEqual(new Set(['GET /v1/wallet/contacts']));
        return;
      }

      await expectNoSettingsEntry(page, [/^Contacts/]);
      await expect(await contactEntry(page)).toBeDisabled();
      // The address of the page leads to the desk, as any address the wallet does not have.
      await openInApp(page, '/wallet/contacts');
      await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
      await expectDesk(page);
      expect(requests, 'the wallet asks for no contact').toEqual([]);
    });

    test(`${kind} account: a contact is added, chosen, checked and reviewed, changed and deleted`, async ({ page }) => {
      test.setTimeout(480_000);
      if (kind === 'password' && !(await passwordWalletOn(page, `E2E contact ${kind}`))) return;
      test.skip(!(await contactsOn()), 'wallet-api of the harness does not name features.contacts yet');
      const { accountId } = await fundedWallet(page, `E2E contact ${kind}`, kind);
      const address = await receiverAddress();
      const requests = recordRequests(page, ['/v1/wallet/contacts', '/v1/wallet/destination']);

      // Add: wallet-api refuses a text that is no address, then stores the contact.
      await (await contactEntry(page)).click();
      const list = walletPage(page, 'Contacts');
      await list.getByRole('button', { name: 'Add contact' }).click();
      const form = walletPage(page, 'Add contact');
      await form.getByLabel('Name').fill('Anna Muster');
      const field = form.getByLabel('Address', { exact: true });
      await field.fill('not an address');
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(form.getByTestId('passkey-contact-error')).toBeVisible();
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(await storedContacts(accountId)).toEqual([]);
      await field.fill(address);
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(list.getByText('Contact saved.', { exact: true })).toBeVisible();
      expect(await storedContacts(accountId)).toEqual([
        { name: 'Anna Muster', address, kind: 'bitcoinAddress', network: 'BitcoinRegtest' },
      ]);

      // Choose: the address passes the check of a pasted one, and neither name nor address is in the page's address.
      await list.getByRole('button', { name: /^Anna Muster/ }).click();
      const step = sendAmountStep(page);
      await expect(step).toBeVisible();
      await expect(page.getByTestId('passkey-send-contact')).toHaveText('Anna Muster');
      if (await walletApiFeature('destinationCheck', ENV)) {
        expect(requests.filter((request) => request === 'POST /v1/wallet/destination')).toHaveLength(1);
      }
      expect(page.url()).not.toContain(address);
      expect(page.url()).not.toContain('Anna');

      // The review shows the name and the whole address; nothing is sent without its confirmation.
      await fillAmount(step, 50_000);
      await sendContinue(step).click();
      const review = await preparedReview(page, accountId);
      await expect(review.getByTestId('passkey-send-contact')).toHaveText('Anna Muster');
      await expect(review.getByLabel(address)).toBeVisible();
      expect(await outbox(accountId)).toEqual([]);

      // Change and delete, which asks first.
      await openInApp(page, '/wallet/contacts');
      await list.getByRole('button', { name: 'Edit Anna Muster' }).click();
      const edit = walletPage(page, 'Edit contact');
      await edit.getByLabel('Name').fill('Anna M.');
      await edit.getByRole('button', { name: 'Save' }).click();
      await expect(list.getByRole('button', { name: 'Edit Anna M.' })).toBeVisible();
      expect((await storedContacts(accountId)).map((row) => row.name)).toEqual(['Anna M.']);
      await list.getByRole('button', { name: 'Edit Anna M.' }).click();
      await edit.getByRole('button', { name: 'Delete contact' }).click();
      const confirm = walletPage(page, 'Delete contact');
      await expect(confirm.getByText('Delete Anna M.?')).toBeVisible();
      expect(await storedContacts(accountId)).toHaveLength(1);
      await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(list.getByTestId('passkey-contacts-empty')).toBeVisible();
      expect(await storedContacts(accountId)).toEqual([]);
    });
  }
});
