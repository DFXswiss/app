import type { Locator, Page } from '@playwright/test';
import { expect, imagesLoaded, test } from './visual/fixtures';
import {
  enterSendAddress,
  openCameraFixture,
  openSettingsAtRest,
  waitForGlassRest,
  walletPage,
} from './helpers/passkey-spec';
import {
  BITCOIN_ONLY,
  fulfillJson,
  openDesk,
  registerThroughGuidance,
  SEND_DESTINATION,
  WALLET_NETWORK_IDS,
  walletNetworks,
  type DeskRouteOptions,
  type WalletConfigFixture,
} from './helpers/passkey-wallet';

// Baselines of the contact book (/wallet/contacts), which the wallet shows while wallet-api's config names
// `features.contactEvents` as true: the entry in the settings and in the selection behind Send, the list (empty, failed,
// filled, without a hit), adding with a refusal at its field, the choice between several addresses with the reason of the
// ones that cannot be paid now, deleting, a payment to a contact up to the result, and "Save as contact" after a payment
// to an address of no contact. The wallet without that signal keeps the disabled entry: passkey-wallet.spec.ts,
// passkey-choice-send-*. The answers of wallet-api's contact routes are fixtures (`page.route`): these shots prove how the
// page renders them, not that wallet-api gives them (e2e-stack/specs/passkey-contacts.spec.ts runs against it). Every
// state is listed in e2e/visual/passkey-catalog.json.

test.describe.configure({ mode: 'parallel' });

const SIZES = {
  desk: { width: 1280, height: 720 },
  phone: { width: 390, height: 844 },
} as const;
type Size = keyof typeof SIZES;

const CONTACTS_ON: WalletConfigFixture = {
  ...BITCOIN_ONLY,
  // `contactEvents` with `liveUpdates`: the contact book whose changes arrive as events and that compares versions;
  // `contacts` names the routes alone.
  features: {
    ...BITCOIN_ONLY.features,
    contacts: true,
    contactEvents: true,
    liveUpdates: true,
    destinationCheck: true,
  },
};

const TIME = '2026-12-30T10:00:00.000Z';
const address = (id: string, text: string, kind: string, network: string, reason?: string) => ({
  id,
  address: text,
  kind,
  family: kind === 'bitcoinAddress' ? 'bitcoin' : 'spark',
  network,
  usable: reason === undefined,
  ...(reason ? { reason } : {}),
  created: TIME,
});
const contact = (id: string, name: string, ...addresses: ReturnType<typeof address>[]) => ({
  id,
  name,
  // wallet-api answers an opaque text; the wallet hands it back with a change and a delete and shows it nowhere.
  version: `version-of-${id}`,
  addresses,
  created: TIME,
  updated: TIME,
});
const ANNA = contact('c1', 'Anna Muster', address('a1', SEND_DESTINATION, 'bitcoinAddress', 'BitcoinRegtest'));
const SHOP = contact(
  'c2',
  'Corner shop',
  address('a2', 'bcrt1qd7spv5q28348xl4myc8zmh983w5jx32cs707jh', 'bitcoinAddress', 'BitcoinRegtest'),
  address('a3', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', 'bitcoinAddress', 'Bitcoin', 'otherNetwork'),
  address('a4', 'shop@example.com', 'lightningAddress', 'Lightning', 'unsupported'),
);
const limits = { contacts: 200, addressesPerContact: 10, nameLength: 64 };

interface ContactsFixture {
  contacts: ReturnType<typeof contact>[];
  // The list cannot be read.
  fail?: boolean;
}

/** wallet-api's contact routes over `book`, registered after the desk's own routes, so they answer first. */
async function installContacts(page: Page, book: ContactsFixture): Promise<void> {
  // No picture shows an event: the stream the config offers is refused for the session (403), after which the wallet
  // opens none and loads on no timer (passkey-live.ts).
  await page.route(/\/v1\/wallet\/events(\?|$)/, (route) =>
    fulfillJson(route, { statusCode: 403, code: 'WalletFeatureDisabled', message: 'WalletFeatureDisabled' }, 403),
  );
  await page.route(/\/v1\/wallet\/contacts(\/|$)/, (route) => {
    const request = route.request();
    const [id, action] = new URL(request.url()).pathname.split('/contacts')[1].split('/').slice(1);
    if (request.method() === 'GET') {
      if (book.fail) return fulfillJson(route, { statusCode: 500, code: 'InternalServerError', message: 'Error' }, 500);
      return fulfillJson(route, { contacts: book.contacts, limits });
    }
    // The conditional delete is the only one the wallet asks for.
    if (action === 'delete-unchanged') {
      book.contacts = book.contacts.filter((item) => item.id !== id);
      return route.fulfill({ status: 204, body: '' });
    }
    const { name, addresses } = request.postDataJSON() as { name: string; addresses: { address: string }[] };
    // wallet-api's refusal of a text that is no address, as DFXswiss/wallet-api#416 answers it.
    const wrong = addresses.findIndex((item) => !item.address.startsWith('bcrt1'));
    if (wrong >= 0) {
      return fulfillJson(
        route,
        {
          statusCode: 400,
          code: 'ContactAddressUnrecognized',
          message: 'ContactAddressUnrecognized',
          userMessage: 'This is not an address the wallet can save.',
          retryable: false,
          index: wrong,
        },
        400,
      );
    }
    const saved = contact(
      id ?? 'c9',
      name.trim(),
      ...addresses.map((item, index) => address(`n${index}`, item.address, 'bitcoinAddress', 'BitcoinRegtest')),
    );
    book.contacts = [...book.contacts.filter((item) => item.id !== saved.id), saved].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    return fulfillJson(route, saved, id ? 200 : 201);
  });
}

async function openWallet(
  page: Page,
  size: Size,
  book: ContactsFixture,
  options: DeskRouteOptions = {},
): Promise<ContactsFixture> {
  await page.setViewportSize(SIZES[size]);
  await openCameraFixture(page);
  await openDesk(page, 'unlocked', true, {
    config: CONTACTS_ON,
    destination: {
      kind: 'bitcoinAddress',
      family: 'bitcoin',
      normalized: SEND_DESTINATION,
      blockchain: 'BitcoinRegtest',
    },
    ...options,
  });
  await installContacts(page, book);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  // The row of the history is there; its title is for screen readers only in this design.
  await expect(page.getByText('Received Bitcoin', { exact: true })).toBeAttached();
  return book;
}

/** The selection behind Send, whose entry "Send to a contact" is active. */
async function openChoice(page: Page): Promise<Locator> {
  await page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Send or sell' }).click();
  const entry = walletPage(page, 'Send').getByRole('button', { name: /^Send to a contact/ });
  await expect(entry).toBeEnabled();
  return entry;
}

async function openContacts(page: Page): Promise<Locator> {
  await (await openChoice(page)).click();
  await expect(page).toHaveURL(/\/wallet\/contacts\?feature=Passkey(?:&|$)/);
  return walletPage(page, 'Contacts');
}

async function shot(page: Page, name: string): Promise<void> {
  await imagesLoaded(page);
  await page.mouse.move(0, 0);
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot(name, { fullPage: false });
}

for (const size of Object.keys(SIZES) as Size[]) {
  test.describe(`The contact book on the ${size}`, () => {
    test('is offered behind Send, lists the contacts and pays one of them', async ({ page }) => {
      await openWallet(page, size, { contacts: [ANNA, SHOP] }, { prepare: true, submit: 'ok' });
      const entry = await openChoice(page);
      await shot(page, `passkey-contacts-${size}-choice.png`);
      await entry.click();

      const list = walletPage(page, 'Contacts');
      await expect(list.getByRole('button', { name: 'Edit Anna Muster' })).toBeVisible();
      await shot(page, `passkey-contacts-${size}-list.png`);

      // The one address of the contact goes through the check of the send page, and its name stands beside it.
      await list.getByRole('button', { name: /^Anna Muster/ }).click();
      await expect(page).toHaveURL(/\/wallet\/send\/address\?feature=Passkey(?:&|$)/);
      const form = page.getByTestId('passkey-send-form');
      await expect(form.getByTestId('passkey-send-contact')).toHaveText('Anna Muster');
      await expect(form.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', SEND_DESTINATION);
      await form.getByLabel('Amount (BTC)').fill('0.0005');
      await shot(page, `passkey-contacts-${size}-send.png`);

      await form.getByRole('button', { name: 'Continue to review' }).click();
      const review = page.getByTestId('passkey-send-review');
      await expect(review.getByTestId('passkey-send-contact')).toHaveText('Anna Muster');
      await expect(review.getByLabel(SEND_DESTINATION)).toBeVisible();
      await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
      await shot(page, `passkey-contacts-${size}-review.png`);

      await review.getByRole('button', { name: 'Confirm and send' }).click();
      const done = page.getByTestId('passkey-send-done');
      await expect(done.getByRole('status')).toHaveText('Payment sent');
      await expect(done.getByTestId('passkey-send-contact')).toHaveText('Anna Muster');
      await expect(page.getByTestId('passkey-save-contact')).toHaveCount(0);
      await shot(page, `passkey-contacts-${size}-done.png`);
    });

    test('saves an address of no contact after the payment', async ({ page }) => {
      const book = await openWallet(page, size, { contacts: [] }, { prepare: true, submit: 'ok' });
      await openChoice(page);
      await walletPage(page, 'Send')
        .getByRole('button', { name: /^Send Enter/ })
        .click();
      const form = page.getByTestId('passkey-send-form');
      await form.getByRole('textbox', { name: 'Bitcoin address' }).fill(SEND_DESTINATION);
      await expect(form.getByTestId('passkey-send-recipient')).toBeVisible();
      await form.getByLabel('Amount (BTC)').fill('0.0005');
      await form.getByRole('button', { name: 'Continue to review' }).click();
      await page.getByRole('button', { name: 'Confirm and send' }).click();
      const save = page.getByTestId('passkey-save-contact');
      await expect(save).toBeVisible();
      await shot(page, `passkey-contacts-${size}-offer.png`);

      await save.click();
      const sheet = page.getByRole('dialog', { name: 'Add contact' });
      await expect(sheet.getByLabel('Address', { exact: true })).toHaveValue(SEND_DESTINATION);
      await sheet.getByLabel('Name').fill('Anna Muster');
      await shot(page, `passkey-contacts-${size}-offer-form.png`);
      await sheet.getByRole('button', { name: 'Save' }).click();
      await expect(sheet).toHaveCount(0);
      const saved = page.getByText('Contact saved.', { exact: true });
      await expect(saved).toBeFocused();
      await expect(save).toHaveCount(0);
      expect(book.contacts.map((item) => item.name)).toEqual(['Anna Muster']);
      await shot(page, `passkey-contacts-${size}-offer-saved.png`);
    });
  });
}

const SPARK_ADDRESS = 'sparkrt1pgss9x56n2df4x56n2df4x56n2df4x56n2df4x56n2df4x56n2df4x56ft8ssd';

/** The Lightning session of the gate (the handbook's hook of the desk), whose payment is published after its confirmation. */
async function installSparkSession(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const id = '8a1e4c0d-5b7f-4f43-b1de-6c2a9d7e0b22';
    const clientRequestId = '3f2b0c9e-6d55-4c57-9a55-0d1f6f1f2a01';
    const session = {
      sessionState: { status: 'running', attempt: 0 },
      on: () => () => undefined,
      state: () =>
        Promise.resolve({
          session: null,
          wallet: { status: 'idle', errorCode: null, balanceSats: 21000, syncedAt: '2026-12-01T10:00:00.000Z' },
        }),
      payments: () => Promise.resolve({ payments: [] }),
      sends: () => Promise.resolve({ sends: [] }),
      send: async (
        request: { destination: string; amountSats: number },
        confirm: (prepared: unknown, approval: unknown) => Promise<unknown>,
        options: { onProgress: (progress: unknown) => void },
      ) => {
        options.onProgress({ stage: 'preparing', clientRequestId, sendId: id });
        await confirm(
          {
            id,
            clientRequestId,
            destination: { kind: 'sparkAddress', address: request.destination },
            amountSat: request.amountSats,
            feeSat: 0,
            totalSat: request.amountSats,
            swapSats: null,
            amountFiat: null,
            rate: null,
            invoiceExpiresAt: null,
            expiresAt: '2026-12-01T10:05:00.000Z',
            renewals: 0,
            lnurl: null,
          },
          { passkeyRequired: false, approve: () => undefined },
        );
        return {
          send: { id, amountSat: request.amountSats, feeSat: 0, errorCode: null },
          outcome: 'published',
          final: true,
          mayPayAgain: false,
        };
      },
    };
    (window as unknown as { __dfxHandbookSpark?: unknown }).__dfxHandbookSpark = session;
  });
}

test.describe('The states of the contact book', () => {
  test('saves a Spark address of no contact after the payment', async ({ page }) => {
    await installSparkSession(page);
    await openWallet(
      page,
      'phone',
      { contacts: [] },
      {
        config: {
          families: { bitcoin: true, evm: false, spark: true },
          sparkNetwork: 'regtest',
          networks: walletNetworks(...WALLET_NETWORK_IDS),
          features: CONTACTS_ON.features,
        },
        sparkAccount: true,
        destination: { kind: 'sparkAddress', family: 'spark', normalized: SPARK_ADDRESS },
      },
    );
    await openChoice(page);
    await walletPage(page, 'Send')
      .getByRole('button', { name: /^Send Enter/ })
      .click();
    await enterSendAddress(page.getByTestId('passkey-send-form'), SPARK_ADDRESS);
    const view = page.getByTestId('passkey-send-lightning');
    await view.getByLabel('Amount (sats)').fill('1000');
    await view.getByRole('button', { name: 'Continue', exact: true }).click();
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-done')).toContainText('Payment sent');
    await expect(page.getByTestId('passkey-save-contact')).toBeVisible();
    await shot(page, 'passkey-contacts-offer-lightning.png');
  });

  test('is reachable from the settings, which open again on the way back', async ({ page }) => {
    await openWallet(page, 'phone', { contacts: [ANNA, SHOP] });
    await openSettingsAtRest(page);
    const row = page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: /^Contacts/ });
    await row.scrollIntoViewIfNeeded();
    await shot(page, 'passkey-contacts-settings.png');
    await row.click();
    const list = walletPage(page, 'Contacts');
    await list.getByRole('button', { name: 'Back' }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  });

  test('starts empty, refuses a text that is no address and saves the contact', async ({ page }) => {
    await openWallet(page, 'phone', { contacts: [] });
    const list = await openContacts(page);
    await expect(list.getByTestId('passkey-contacts-empty')).toBeVisible();
    await shot(page, 'passkey-contacts-empty.png');

    await list.getByRole('button', { name: 'Add contact' }).click();
    const form = walletPage(page, 'Add contact');
    await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    await shot(page, 'passkey-contacts-add.png');
    await form.getByLabel('Name').fill('Anna Muster');
    const field = form.getByLabel('Address', { exact: true });
    await field.fill('not an address');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form.getByTestId('passkey-contact-error')).toBeVisible();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toBeFocused();
    await shot(page, 'passkey-contacts-add-refused.png');

    await field.fill(SEND_DESTINATION);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(list.getByRole('status').filter({ hasText: 'Contact saved.' })).toBeVisible();
    await expect(list.getByRole('button', { name: 'Edit Anna Muster' })).toBeVisible();
    await shot(page, 'passkey-contacts-saved.png');
  });

  test('searches, asks which address, and says why one cannot be paid now', async ({ page }) => {
    await openWallet(page, 'phone', { contacts: [ANNA, SHOP] });
    const list = await openContacts(page);
    const search = list.getByRole('searchbox', { name: 'Search contacts' });
    await search.fill('zzz');
    await expect(list.getByText('No contact found')).toBeVisible();
    await shot(page, 'passkey-contacts-no-hit.png');
    await search.fill('shop');
    await list.getByRole('button', { name: /^Corner shop/ }).click();
    const choice = walletPage(page, 'Choose an address');
    await expect(choice.getByRole('button', { name: /bcrt1qd7spv5/ })).toBeEnabled();
    await expect(choice.getByRole('button', { name: /bc1qw508/ })).toBeDisabled();
    await expect(choice.getByRole('button', { name: /shop@example.com/ })).toBeDisabled();
    await shot(page, 'passkey-contacts-addresses.png');
  });

  test('changes a contact and deletes it only after a confirmation', async ({ page }) => {
    const book = await openWallet(page, 'phone', { contacts: [ANNA, SHOP] });
    const list = await openContacts(page);
    await list.getByRole('button', { name: 'Edit Corner shop' }).click();
    const form = walletPage(page, 'Edit contact');
    await expect(form.getByLabel('Name')).toHaveValue('Corner shop');
    await shot(page, 'passkey-contacts-edit.png');
    await form.getByRole('button', { name: 'Delete contact' }).click();
    const confirm = walletPage(page, 'Delete contact');
    await expect(confirm.getByText('Delete Corner shop?')).toBeVisible();
    await shot(page, 'passkey-contacts-delete.png');
    expect(book.contacts).toHaveLength(2);
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(list.getByRole('status').filter({ hasText: 'Contact deleted.' })).toBeVisible();
    await expect(list.getByRole('button', { name: 'Edit Corner shop' })).toHaveCount(0);
    expect(book.contacts).toHaveLength(1);
  });

  test('says when the list cannot be read and reads it again', async ({ page }) => {
    const book = await openWallet(page, 'phone', { contacts: [ANNA], fail: true });
    const list = await openContacts(page);
    await expect(list.getByRole('alert')).toBeVisible();
    await shot(page, 'passkey-contacts-error.png');
    book.fail = false;
    await list.getByRole('button', { name: 'Try again' }).click();
    await expect(list.getByRole('button', { name: 'Edit Anna Muster' })).toBeVisible();
  });
});
