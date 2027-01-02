/**
 * The contact book of the DFX Web Wallet (/wallet/contacts) against the real wallet-api, for an account with a PRF
 * passkey and for a password account: the contact book needs no key of the wallet, so both have it alike.
 *
 * wallet-api names the contact book the app can use in `features.contactEvents` of GET /v1/wallet/config
 * (DFXswiss/wallet-api#477): the routes, a version on every contact, the conditional deletion
 * (POST /v1/wallet/contacts/:id/delete-unchanged) and the event `contacts` of GET /v1/wallet/events, which exists
 * while it names `features.liveUpdates`. The app follows these answers alone (CONTRIBUTING.md, "No app pull request
 * waits for the backend"); `features.contacts`, which an instance with the routes but without versions and events
 * names, opens nothing. The first case runs in either position and proves the one it finds: without the signal the wallet keeps its
 * disabled entries, has no row in the settings, leads /wallet/contacts to the desk and asks for no contact route; with
 * it the entries lead to the list. The second case needs the routes, so it is skipped with its reason while wallet-api
 * does not name them: a contact is added, chosen, checked like a pasted address (POST /v1/wallet/destination), prepared
 * for the review with its name beside its address, changed and deleted. The third case, skipped alike, pays an address
 * of no contact, saves it with "Save as contact" and pays it again, which offers nothing.
 *
 * Two cases, skipped alike, run one password account in two browsers, as two devices with the synced passkey: what one
 * saves, changes and deletes appears in the other without a reload and without a request on a timer (the event), and
 * after the other was offline (the reading of the reconnect); a change and a deletion made from a state another device
 * has replaced meanwhile are refused by wallet-api (409 ContactChanged), and the stored contact stays as the other
 * device saved it.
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

import type { Browser, BrowserContext, Locator, Page, Route } from '@playwright/test';
import { expect, test } from './fixtures';
import { allowHostedNames, openWalletAt } from './fixtures/hosted-wallet';
import {
  confirmAndSend,
  createWallet,
  ENV,
  fillAmount,
  fundedWallet,
  passwordWalletOn,
  preparedReview,
  recordRequests,
  WALLET_PASSWORD,
} from './fixtures/passkey-send-flow';
import {
  chooseDeskAction,
  expectDesk,
  expectNoSettingsEntry,
  glassOn,
  installPrfAuthenticator,
  openSendAmount,
  sendContinue,
  walletPage,
  type StoredPasskey,
  type VirtualPasskeyDevice,
} from './fixtures/passkey-wallet';
import { switchOn } from './fixtures/password-wallet';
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

/**
 * Whether the wallet has a contact book (contactBookOffered of passkey-contacts-api.ts): wallet-api's signal, its event
 * stream and the app's use of that stream. The positions of wallet-api are recorded on the case as the switch report
 * of the harness reads them.
 */
async function contactsOn(): Promise<boolean> {
  const events = await walletApiFeature('contactEvents', ENV);
  const stream = await walletApiFeature('liveUpdates', ENV);
  test
    .info()
    .annotations.push(
      { type: 'switch', description: `wallet-api:contactEvents=${events ? 'on' : 'off'}` },
      { type: 'switch', description: `wallet-api:liveUpdates=${stream ? 'on' : 'off'}` },
    );
  return events && stream && switchOn('walletLiveUpdates');
}

const NOT_NAMED =
  'wallet-api of the harness does not push the changes of the contact book yet (features.contactEvents)';
// The sentences of passkey-contacts-api.ts (CONTACT_CHANGED, CONTACT_DELETE_CHANGED).
const CHANGED_ELSEWHERE = 'This contact was changed on another device. Nothing was saved. Check it and save again.';
const DELETE_CHANGED_ELSEWHERE =
  'This contact was changed on another device. It was not deleted. Check it and delete again.';

/** A virtual-authenticator passkey in the form `WebAuthn.addCredential` takes (credential id in base64). */
function asAddable(passkey: StoredPasskey): StoredPasskey {
  const base64 = passkey.credentialId.replace(/-/g, '+').replace(/_/g, '/');
  return { ...passkey, credentialId: base64 + '='.repeat((4 - (base64.length % 4)) % 4) };
}

/**
 * The second device of a password account: another browser with the same passkey (synced), signed in with the
 * password and on the contact book.
 */
async function secondDevice(
  browser: Browser,
  device: VirtualPasskeyDevice,
  origin: string,
): Promise<{ context: BrowserContext; other: Page }> {
  const [passkey] = await device.passkeys();
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US' });
  const other = await context.newPage();
  await allowHostedNames(other);
  const otherDevice = await installPrfAuthenticator(other, { prf: false });
  await otherDevice.addPasskey(asAddable(passkey));
  await openWalletAt(other, origin);
  await other.getByRole('button', { name: 'Log in' }).click();
  await other.getByLabel('Password', { exact: true }).fill(WALLET_PASSWORD, { timeout: 30_000 });
  await other.getByRole('button', { name: 'Unlock' }).click();
  await expectDesk(other);
  await openInApp(other, '/wallet/contacts');
  await expect(walletPage(other, 'Contacts').getByTestId('passkey-contacts-empty')).toBeVisible();
  return { context, other };
}

/** Adds a contact with one address on the list of `page`. */
async function addContact(page: Page, name: string, address: string): Promise<void> {
  const list = walletPage(page, 'Contacts');
  await list.getByRole('button', { name: 'Add contact' }).click();
  const form = walletPage(page, 'Add contact');
  await form.getByLabel('Name').fill(name);
  await form.getByLabel('Address', { exact: true }).fill(address);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(list.getByRole('button', { name: `Edit ${name}` })).toBeVisible();
}

/** Renames a contact on the list of `page`. */
async function renameContact(page: Page, from: string, to: string): Promise<void> {
  const list = walletPage(page, 'Contacts');
  await list.getByRole('button', { name: `Edit ${from}` }).click();
  const edit = walletPage(page, 'Edit contact');
  await edit.getByLabel('Name').fill(to);
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(list.getByRole('button', { name: `Edit ${to}` })).toBeVisible();
}

/** The requests of `page` for the list of contacts, to prove that a list was read because of an event alone. */
function listReadings(page: Page): { count: () => number } {
  let count = 0;
  page.on('request', (request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname === '/v1/wallet/contacts') count += 1;
  });
  return { count: () => count };
}

/**
 * Keeps the list of `page` as it is: no reading of it is answered until the returned function is called, so the page
 * acts on a state another device has replaced, as a device does whose event or reading has not arrived yet.
 */
async function holdList(page: Page): Promise<() => Promise<void>> {
  const held = (url: URL) => url.pathname === '/v1/wallet/contacts';
  const handler = (route: Route) => (route.request().method() === 'GET' ? route.abort() : route.continue());
  await page.route(held, handler);
  return () => page.unroute(held, handler);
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
      test.skip(!(await contactsOn()), NOT_NAMED);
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
      test.skip(!(await contactsOn()), NOT_NAMED);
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

  test('password account on two devices: what one saves, changes and deletes reaches the other as an event, and after it was offline', async ({
    page,
    browser,
  }) => {
    test.setTimeout(600_000);
    if (!(await passwordWalletOn(page, 'E2E contacts two devices'))) return;
    test.skip(!(await contactsOn()), NOT_NAMED);
    const { accountId, device, origin } = await createWallet(page, 'E2E contacts two devices', 'password');
    const address = await receiverAddress();
    await openInApp(page, '/wallet/contacts');
    const list = walletPage(page, 'Contacts');
    await expect(list.getByTestId('passkey-contacts-empty')).toBeVisible();
    const { context, other } = await secondDevice(browser, device, origin);
    try {
      const otherList = walletPage(other, 'Contacts');
      const readings = listReadings(other);

      // Saved on the first device: the second one shows it without a reload, by one reading the event asked for.
      await addContact(page, 'Anna Muster', address);
      await expect(otherList.getByRole('button', { name: 'Edit Anna Muster' })).toBeVisible();
      expect(readings.count(), 'the second device read the list after the event').toBeGreaterThanOrEqual(1);
      const afterEvent = readings.count();
      // Nothing is read on a timer: without a change the second device asks for nothing.
      await other.waitForTimeout(20_000);
      expect(readings.count(), 'no reading without an event').toBe(afterEvent);

      // Changed on the first device.
      await renameContact(page, 'Anna Muster', 'Anna M.');
      await expect(otherList.getByRole('button', { name: 'Edit Anna M.' })).toBeVisible();
      await expect(otherList.getByRole('button', { name: 'Edit Anna Muster' })).toHaveCount(0);

      // Offline, the second device gets no event; back online it reads what it missed.
      await context.setOffline(true);
      await renameContact(page, 'Anna M.', 'Anna Meier');
      expect((await storedContacts(accountId)).map((row) => row.name)).toEqual(['Anna Meier']);
      // Offline the desk shows its offline view in place of every wallet page (switch walletOfflineView), so the list
      // is not in sight then; without the switch the list stays as it was read last.
      if (switchOn('walletOfflineView')) {
        await expect(other.getByTestId('passkey-offline')).toBeVisible({ timeout: 30_000 });
        await expect(otherList.getByRole('button', { name: 'Edit Anna Meier' })).toHaveCount(0);
      } else {
        await expect(otherList.getByRole('button', { name: 'Edit Anna M.' })).toBeVisible();
      }
      await context.setOffline(false);
      await expect(otherList.getByRole('button', { name: 'Edit Anna Meier' })).toBeVisible();

      // Deleted on the second device: the first one shows the empty list.
      await otherList.getByRole('button', { name: 'Edit Anna Meier' }).click();
      await walletPage(other, 'Edit contact').getByRole('button', { name: 'Delete contact' }).click();
      await walletPage(other, 'Delete contact').getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(otherList.getByTestId('passkey-contacts-empty')).toBeVisible();
      expect(await storedContacts(accountId)).toEqual([]);
      await expect(list.getByTestId('passkey-contacts-empty')).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('password account on two devices: a change and a deletion from a state the other device replaced are refused, and the contact stays as it was saved', async ({
    page,
    browser,
  }) => {
    test.setTimeout(600_000);
    if (!(await passwordWalletOn(page, 'E2E contacts stale'))) return;
    test.skip(!(await contactsOn()), NOT_NAMED);
    const { accountId, device, origin } = await createWallet(page, 'E2E contacts stale', 'password');
    const address = await receiverAddress();
    const stored = { address, kind: 'bitcoinAddress', network: 'BitcoinRegtest' };
    await openInApp(page, '/wallet/contacts');
    await expect(walletPage(page, 'Contacts').getByTestId('passkey-contacts-empty')).toBeVisible();
    const { context, other } = await secondDevice(browser, device, origin);
    try {
      const otherList = walletPage(other, 'Contacts');
      const requests = recordRequests(other, ['/v1/wallet/contacts']);
      await addContact(page, 'Anna Muster', address);
      await expect(otherList.getByRole('button', { name: 'Edit Anna Muster' })).toBeVisible();

      // The second device has the form open and gets no newer list; the first one saves a change.
      await otherList.getByRole('button', { name: 'Edit Anna Muster' }).click();
      const edit = walletPage(other, 'Edit contact');
      let release = await holdList(other);
      await renameContact(page, 'Anna Muster', 'Anna First');
      await edit.getByLabel('Name').fill('Anna Second');
      await edit.getByRole('button', { name: 'Save' }).click();
      await expect(edit.getByTestId('passkey-contact-error')).toHaveText(CHANGED_ELSEWHERE);
      expect(await storedContacts(accountId)).toEqual([{ name: 'Anna First', ...stored }]);
      // The entry stays; with the list read again the form names what a save would replace, and the save then counts.
      await expect(edit.getByLabel('Name')).toHaveValue('Anna Second');
      await release();
      await renameContact(page, 'Anna First', 'Anna Third');
      await expect(edit.getByTestId('passkey-contact-overtaken')).toContainText('Anna Third');
      await edit.getByRole('button', { name: 'Save' }).click();
      await expect(otherList.getByRole('button', { name: 'Edit Anna Second' })).toBeVisible();
      expect(await storedContacts(accountId)).toEqual([{ name: 'Anna Second', ...stored }]);

      // The deletion: the question shows a state the first device replaces before the answer.
      await otherList.getByRole('button', { name: 'Edit Anna Second' }).click();
      await edit.getByRole('button', { name: 'Delete contact' }).click();
      const confirm = walletPage(other, 'Delete contact');
      await expect(confirm.getByText('Delete Anna Second?')).toBeVisible();
      release = await holdList(other);
      await renameContact(page, 'Anna Second', 'Anna Fourth');
      await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(confirm.getByText(DELETE_CHANGED_ELSEWHERE, { exact: true })).toBeVisible();
      expect(await storedContacts(accountId)).toEqual([{ name: 'Anna Fourth', ...stored }]);
      await release();
      // No deletion went to another route than the conditional one.
      expect(requests.filter((request) => /\/delete(?:$|[^-])/.test(request))).toEqual([]);
      expect(requests.some((request) => /^POST \/v1\/wallet\/contacts\/[^/]+\/delete-unchanged$/.test(request))).toBe(
        true,
      );
    } finally {
      await context.close();
    }
  });
});
