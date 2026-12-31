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
 * changed and deleted. The third case, skipped alike, pays an address of no contact, saves it with "Save as contact" and
 * pays it again, which offers nothing.
 *
 * The cases run on the isolated loc build on http://localhost:3005 (BitcoinRegtest) against wallet-api of DEV's profile
 * (fixtures/passkey-send-flow.ts). wallet-api counts the regtest chain among the test networks, so a contact's address
 * of that chain can be chosen on Testnet only. The Send page of Testnet pays on Waystone, which this build does not have
 * (src/util/waystone-wallet.ts, waystoneEnvironmentAllowed) and whose addresses (bcrt1z…) are others, so no case can pay
 * that address of a contact: the contact of the second case has one, shown with its reason, and the Spark address of a
 * second wallet, which is chosen. The Spark simulator of DEV's sync service serves both (fixtures/spark.ts). The review
 * of an on-chain payment to a contact is the gate's (e2e/passkey-contacts.spec.ts) and Jest's
 * (src/__tests__/passkey-send-contact.test.tsx), a contact on Testnet is Jest's (src/__tests__/passkey-desk.test.tsx,
 * src/__tests__/passkey-waystone.test.tsx).
 *
 * Owns no route: /wallet/contacts is claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  confirmAndSend,
  createWallet,
  ENV,
  fillAmount,
  fundedWallet,
  passwordWalletOn,
  preparedReview,
  recordRequests,
} from './fixtures/passkey-send-flow';
import {
  chooseDeskAction,
  expectDesk,
  expectNoSettingsEntry,
  glassOn,
  openSendAmount,
  sendContinue,
  walletPage,
} from './fixtures/passkey-wallet';
import { receiverAddress } from './fixtures/regtest';
import {
  newSparkWallet,
  openSparkAddress,
  receiveFromFaucet,
  scannedOffer,
  sparkBrowserArgs,
  sparkPayments,
} from './fixtures/spark';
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

test.use({ launchOptions: { args: sparkBrowserArgs() }, locale: 'en-US', actionTimeout: 60_000 });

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

    test(`${kind} account: a contact is added, chosen, checked and reviewed, changed and deleted`, async ({
      page,
      browser,
    }) => {
      test.setTimeout(900_000);
      if (kind === 'password' && !(await passwordWalletOn(page, `E2E contact ${kind}`))) return;
      test.skip(!(await contactsOn()), 'wallet-api of the harness does not name features.contacts yet');
      const receiver = await newSparkWallet(browser, `E2E contact receiver ${kind}`);
      const sparkAddress = await openSparkAddress(receiver.page);
      await receiver.context.close();
      const regtestAddress = await receiverAddress();
      const { accountId } = await createWallet(page, `E2E contact ${kind}`, kind);
      await receiveFromFaucet({ page, accountId }, 10_000);
      const requests = recordRequests(page, ['/v1/wallet/contacts', '/v1/wallet/destination']);

      // Add: wallet-api refuses a text that is no address, then stores the contact with both addresses.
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
      await field.fill(regtestAddress);
      await form.getByRole('button', { name: 'Add another address' }).click();
      await form.getByLabel('Address 2', { exact: true }).fill(sparkAddress);
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(list.getByText('Contact saved.', { exact: true })).toBeVisible();
      expect(await storedContacts(accountId)).toEqual([
        { name: 'Anna Muster', address: regtestAddress, kind: 'bitcoinAddress', network: 'BitcoinRegtest' },
        { name: 'Anna Muster', address: sparkAddress, kind: 'sparkAddress', network: 'Spark' },
      ]);

      // Choose: the address of the test chain says why it cannot be paid; the other passes the check of a pasted one,
      // and neither name nor address is in the page's address.
      await list.getByRole('button', { name: /^Anna Muster/ }).click();
      const choice = walletPage(page, 'Choose an address');
      const closed = choice.getByRole('button', { name: /^Bitcoin address/ });
      await expect(closed).toBeDisabled();
      await expect(closed).toContainText('Belongs to a network that is not in use now.');
      await choice.getByRole('button', { name: /^Spark address/ }).click();
      const payment = page.getByTestId('passkey-send-lightning');
      await expect(payment.getByTestId('passkey-send-contact')).toHaveText('Anna Muster');
      expect(requests.filter((request) => request === 'POST /v1/wallet/destination')).toHaveLength(1);
      expect(page.url()).not.toContain(sparkAddress);
      expect(page.url()).not.toContain('Anna');

      // The review shows the name and the whole address; nothing is sent without its confirmation.
      expect((await scannedOffer(page, 1_000)).amount).toBe(1_000);
      await expect(payment.getByTestId('passkey-send-contact')).toHaveText('Anna Muster');
      await expect(payment.getByText(sparkAddress, { exact: true }).first()).toBeVisible();
      expect((await sparkPayments(accountId)).filter((row) => row.direction === 'send')).toEqual([]);

      // Change and delete, which asks first.
      await openInApp(page, '/wallet/contacts');
      await list.getByRole('button', { name: 'Edit Anna Muster' }).click();
      const edit = walletPage(page, 'Edit contact');
      await edit.getByLabel('Name').fill('Anna M.');
      await edit.getByRole('button', { name: 'Save' }).click();
      await expect(list.getByRole('button', { name: 'Edit Anna M.' })).toBeVisible();
      expect((await storedContacts(accountId)).map((row) => row.name)).toEqual(['Anna M.', 'Anna M.']);
      await list.getByRole('button', { name: 'Edit Anna M.' }).click();
      await edit.getByRole('button', { name: 'Delete contact' }).click();
      const confirm = walletPage(page, 'Delete contact');
      await expect(confirm.getByText('Delete Anna M.?')).toBeVisible();
      expect(await storedContacts(accountId)).toHaveLength(2);
      await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(list.getByTestId('passkey-contacts-empty')).toBeVisible();
      expect(await storedContacts(accountId)).toEqual([]);
    });

    test(`${kind} account: the address of a payment is saved as a contact`, async ({ page }) => {
      test.setTimeout(900_000);
      // No camera: the glass design offers «Enter address» only while there is no camera picture.
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: { getUserMedia: () => Promise.reject(new DOMException('No camera', 'NotFoundError')) },
        });
      });
      if (kind === 'password' && !(await passwordWalletOn(page, `E2E contact saved ${kind}`))) return;
      test.skip(!(await contactsOn()), 'wallet-api of the harness does not name features.contacts yet');
      const { accountId } = await fundedWallet(page, `E2E contact saved ${kind}`, kind);
      const address = await receiverAddress();
      const save = page.getByTestId('passkey-save-contact');

      // Nothing is offered before the payment was sent.
      const pay = async () => {
        const step = await openSendAmount(page, address, ENV);
        await fillAmount(step, 15_000);
        await sendContinue(step).click();
        const review = await preparedReview(page, accountId);
        await expect(save).toHaveCount(0);
        return confirmAndSend(page, review);
      };
      await pay();
      await save.click();
      const sheet = page.getByRole('dialog', { name: 'Add contact' });
      await expect(sheet.getByLabel('Address', { exact: true })).toHaveValue(address);
      expect(await storedContacts(accountId)).toEqual([]);
      await sheet.getByLabel('Name').fill('Anna Muster');
      await sheet.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('Contact saved.', { exact: true })).toBeVisible();
      await expect(save).toHaveCount(0);
      expect(await storedContacts(accountId)).toEqual([
        { name: 'Anna Muster', address, kind: 'bitcoinAddress', network: 'BitcoinRegtest' },
      ]);

      // The address is a contact's now: after the next payment to it the list is read, and nothing is offered.
      await openInApp(page, '/wallet');
      await expectDesk(page);
      const read = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/v1/wallet/contacts' && response.ok(),
        { timeout: 600_000 },
      );
      await pay();
      await (await read).finished();
      // The page has the list and still offers nothing.
      await page.waitForTimeout(1_000);
      await expect(save).toHaveCount(0);
    });
  }
});
