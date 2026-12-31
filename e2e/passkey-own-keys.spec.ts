import { expect, imagesLoaded, test, type Locator, type Page, type Route } from './visual/fixtures';
import {
  combinedKeySetPayment,
  keySet,
  PREPARED_ID,
  preparedKeySetPayment,
  THREE_DEVICES,
  WITH_WALLET,
  type KeySetFixture,
} from './helpers/multisig-wallet';
import { enterSendAddress, TO_REVIEW, waitForGlassRest } from './helpers/passkey-spec';
import {
  BITCOIN_ONLY,
  DESK_SESSION,
  SEND_AMOUNT,
  SEND_DESTINATION,
  deskConfirmationChallenge,
  fulfillJson,
  openDesk,
  openSettingsGroup,
  registerThroughGuidance,
  type WalletConfigFixture,
} from './helpers/passkey-wallet';

// Baselines of the 2-of-3 wallets of own keys on /wallet/ultra: the setup, an existing wallet by its descriptor, the
// proof of a key, and the view of a wallet with Receive, Send, its sheet and the removal. Every state is listed in
// e2e/visual/passkey-catalog.json. A password wallet and an e-mail wallet show the same screens, so each state has one shot.
//
// The answers of wallet-api are fixtures (helpers/multisig-wallet.ts): no wallet-api stored a descriptor or prepared a
// payment. No device is connected; for the states of a connect the browser's device chooser is replaced by one nobody
// answers or everybody closes. What needs a BitBox02 is in the catalog as unreachable;
// src/__tests__/passkey-hardware-multisig-*.test.tsx cover it with a stand-in of the device.
test.describe.configure({ mode: 'parallel' });

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 720 };

// wallet-api with the function `ultra`; its account view says with `ownKeys` that it takes wallets of own keys.
const ULTRA_CONFIG: WalletConfigFixture = {
  ...BITCOIN_ONLY,
  features: { ...BITCOIN_ONLY.features, ultra: true },
};

const THREE = keySet('6a1f0c52-3b7d-4e8a-9c10-2d5e7f8a9b01', THREE_DEVICES);
const SHARED = keySet('6a1f0c52-3b7d-4e8a-9c10-2d5e7f8a9b02', WITH_WALLET);
const UNBOUND: Partial<KeySetFixture> = { bound: false, spendable: 0 };

const refuse =
  (status: number, code: string) =>
  (route: Route): Promise<void> =>
    fulfillJson(route, { statusCode: status, code, message: code }, status);

interface OwnKeysAnswers {
  // The key sets of the account view.
  wallets?: KeySetFixture[];
  // Whether the account view fails, asked at every read.
  failed?: () => boolean;
  // Whether the account view leaves a read without an answer, asked at every read.
  pending?: () => boolean;
  // The descriptor with a proof; without one it is stored.
  bind?: (route: Route) => Promise<void>;
  remove?: (route: Route) => Promise<void>;
}

async function installOwnKeysRoutes(page: Page, answers: OwnKeysAnswers): Promise<void> {
  const { wallets = [] } = answers;
  const on = (path: string, answer: (route: Route) => Promise<void>) =>
    page.route((url) => url.pathname.endsWith(`/wallet/ultra/BitcoinRegtest/${path}`), answer);
  await on('account', (route) => {
    if (answers.pending?.()) return new Promise(() => undefined);
    if (answers.failed?.()) return refuse(500, 'InternalError')(route);
    return fulfillJson(route, { wallets, unresolvedPayment: null, ownKeys: true });
  });
  await on('descriptor/challenge', (route) => {
    const { descriptor } = JSON.parse(route.request().postData() ?? '{}') as { descriptor: string };
    return fulfillJson(
      route,
      {
        challengeId: '44444444-4444-4444-8444-444444444444',
        message: `DFX Web Wallet key proof ${descriptor.slice(-8)} ${'a7'.repeat(16)}`,
        expiresAt: '2099-01-01T00:00:00.000Z',
      },
      201,
    );
  });
  await on('descriptor', (route) => {
    const { descriptor, proofs } = JSON.parse(route.request().postData() ?? '{}') as {
      descriptor: string;
      proofs?: unknown[];
    };
    if (proofs && answers.bind) return answers.bind(route);
    const stored = keySet(SHARED.id, descriptor);
    return fulfillJson(route, { id: stored.id, descriptor, firstAddress: stored.addresses[0].address }, 201);
  });
  await on('descriptor/delete', answers.remove ?? ((route) => route.fulfill({ status: 204 })));
  const prepared = preparedKeySetPayment(WITH_WALLET);
  await on('prepare', (route) => fulfillJson(route, prepared, 201));
  // The passkey confirmation is bound to this payment, not to the one the routes of the desk prepare.
  await page.route(
    (url) => url.pathname.endsWith(`/bitcoin/BitcoinRegtest/prepare/${PREPARED_ID}/confirm/begin`),
    (route) => fulfillJson(route, deskConfirmationChallenge(PREPARED_ID, String(prepared.txid), DESK_SESSION)),
  );
  await on('combine', (route) => fulfillJson(route, combinedKeySetPayment(route.request().postData()), 200));
}

// Settings › Security › DFX Ultra of an open wallet.
async function openUltra(page: Page, answers: OwnKeysAnswers = {}): Promise<Locator> {
  await page.setViewportSize(MOBILE);
  await openDesk(page, 'unlocked', true, { config: ULTRA_CONFIG });
  await registerThroughGuidance(page);
  await expect(page.getByText('Received Bitcoin', { exact: true })).toHaveClass('sr-only');
  await installOwnKeysRoutes(page, answers);
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Security');
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'DFX Ultra' }).click();
  const ultra = page.getByRole('region', { name: 'DFX Ultra', exact: true });
  await expect(ultra.getByRole('button', { name: 'Choose your setup' })).toBeVisible();
  return ultra;
}

// The choice among the setups, with those of own keys.
async function openSetups(page: Page, answers: OwnKeysAnswers = {}): Promise<Locator> {
  const ultra = await openUltra(page, answers);
  await ultra.getByRole('button', { name: 'Choose your setup' }).click();
  await expect(ultra.getByRole('group', { name: 'Choose your setup' }).getByRole('button')).toHaveCount(5);
  return ultra;
}

async function choose(page: Page, setup: string, answers: OwnKeysAnswers = {}): Promise<void> {
  const ultra = await openSetups(page, answers);
  await ultra.getByRole('group', { name: 'Choose your setup' }).getByRole('button', { name: setup }).click();
  await ultra.getByRole('button', { name: 'Continue', exact: true }).click();
}

// The step of an existing wallet, whose camera states why it is off in a browser without one.
async function openAdd(page: Page, answers: OwnKeysAnswers = {}): Promise<Locator> {
  await choose(page, 'Add an existing multisig wallet', answers);
  const add = page.getByTestId('multisig-add');
  await expect(add.getByRole('region', { name: 'Key of this DFX Web Wallet' })).toBeVisible();
  return add;
}

async function enterDescriptor(page: Page, add: Locator, text: string): Promise<Locator> {
  await add.getByRole('button', { name: 'Enter', exact: true }).click();
  const entry = page.getByTestId('passkey-recipient-manual');
  await entry.getByRole('textbox', { name: 'Descriptor of the wallet' }).fill(text);
  return entry;
}

// The view of the first key set of the account.
async function openKeySet(page: Page, wallet: KeySetFixture, answers: OwnKeysAnswers = {}): Promise<Locator> {
  await openUltra(page, { ...answers, wallets: [wallet] });
  await page.locator(`button[data-key-set="${wallet.id}"]`).click();
  const view = page.getByTestId('multisig-wallet');
  await expect(
    view.getByRole('heading', { name: `Multisig wallet ${wallet.descriptor.slice(-8)}`, exact: true }),
  ).toBeVisible();
  return view;
}

// The review of a payment of the wallet that this wallet and two BitBox02 share.
async function openReview(page: Page): Promise<Locator> {
  const view = await openKeySet(page, SHARED);
  await view.getByRole('button', { name: 'Send', exact: true }).click();
  const form = page.getByTestId('passkey-send-form');
  await enterSendAddress(form, SEND_DESTINATION);
  await expect(form.getByTestId('passkey-send-recipient')).toBeVisible();
  await form.getByRole('textbox', { name: 'Amount (BTC)' }).fill(String(SEND_AMOUNT / 1e8));
  await form.getByRole('button', { name: TO_REVIEW }).click();
  await expect(page.getByTestId('multisig-send-signatures')).toHaveText('0 of 2 signatures');
  return page.getByTestId('passkey-send-review');
}

// "Reload data", whose answer does not come: the page says that it reloads, and the button starts no second one.
async function reloadUnanswered(page: Page): Promise<void> {
  const reload = page.getByRole('button', { name: 'Reload data' });
  await reload.click();
  await expect(page.getByRole('status').filter({ hasText: 'Reloading…' })).toBeVisible();
  await expect(reload).toBeDisabled();
}

// The browser's device chooser: one nobody answers, or one the visitor closes.
async function replaceDeviceChooser(page: Page, answer: 'open' | 'closed'): Promise<void> {
  await page.addInitScript((open) => {
    Object.defineProperty(navigator, 'hid', {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        getDevices: () => Promise.resolve([]),
        requestDevice: () => (open ? new Promise(() => undefined) : Promise.resolve([])),
      }),
    });
  }, answer === 'open');
}

async function shot(page: Page, name: string): Promise<void> {
  await imagesLoaded(page);
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

async function shotBoth(page: Page, name: string): Promise<void> {
  await shot(page, `${name}.png`);
  await page.setViewportSize(DESKTOP);
  await shot(page, `${name}-desktop.png`);
}

test.describe('Multisig wallets of own keys', () => {
  test('lists the wallets of the account on the explanation of DFX Ultra', async ({ page }) => {
    const ultra = await openUltra(page, { wallets: [THREE, { ...SHARED, ...UNBOUND }] });
    const listed = ultra.getByRole('region', { name: 'Your multisig wallets' }).getByRole('listitem');
    await expect(listed).toHaveCount(2);
    await expect(listed.nth(1)).toContainText('Not confirmed yet');
    await shotBoth(page, 'passkey-own-keys-list');
  });

  test('offers the setups of own keys beside those with a key of DFX', async ({ page }) => {
    const ultra = await openSetups(page);
    await ultra.getByRole('button', { name: 'Three BitBox02' }).click();
    await expect(ultra.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
    await shotBoth(page, 'passkey-own-keys-setups');
  });

  for (const [setup, name, keys] of [
    ['Three BitBox02', 'three', 0],
    ['Two BitBox02 and this wallet', 'shared', 1],
  ] as const) {
    test(`asks for the first BitBox02 of a new wallet: ${setup}`, async ({ page }) => {
      await choose(page, setup);
      const step = page.getByTestId('multisig-setup-keys');
      await expect(step.getByRole('list', { name: 'Keys' }).getByRole('listitem')).toHaveCount(keys);
      await expect(step.getByRole('button', { name: 'Connect BitBox02' })).toBeEnabled();
      await shot(page, `passkey-own-keys-setup-${name}.png`);
    });
  }

  test('waits for the BitBox02 the visitor connects', async ({ page }) => {
    await replaceDeviceChooser(page, 'open');
    await choose(page, 'Three BitBox02');
    await page.getByRole('button', { name: 'Connect BitBox02' }).click();
    await expect(page.getByText('Unlock your BitBox02 and confirm there.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-own-keys-connecting.png');
  });

  test('says when the visitor closed the device chooser', async ({ page }) => {
    await replaceDeviceChooser(page, 'closed');
    await choose(page, 'Three BitBox02');
    await page.getByRole('button', { name: 'Connect BitBox02' }).click();
    await expect(page.getByTestId('multisig-setup-keys').getByRole('alert')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connect BitBox02' })).toBeEnabled();
    await shot(page, 'passkey-own-keys-connect-error.png');
  });

  test('takes the descriptor of an existing wallet and shows the key of this one', async ({ page }) => {
    const add = await openAdd(page);
    await expect(add.getByRole('button', { name: 'Paste', exact: true })).toBeVisible();
    await shotBoth(page, 'passkey-own-keys-add');
  });

  test('says why a text is no wallet it takes', async ({ page }) => {
    const entry = await enterDescriptor(page, await openAdd(page), `${THREE_DEVICES.slice(0, -1)}q`);
    await expect(entry.getByTestId('passkey-send-address-error')).not.toBeEmpty();
    await expect(entry.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
    await shot(page, 'passkey-own-keys-add-refused.png');
  });

  test('shows the keys of an existing wallet, then asks for a second key where another account uses it', async ({
    page,
  }) => {
    const add = await openAdd(page, { bind: refuse(409, 'SecondProofRequired') });
    const entry = await enterDescriptor(page, add, WITH_WALLET);
    await entry.getByRole('button', { name: 'Continue', exact: true }).click();
    const keys = page.getByTestId('multisig-add-keys');
    await expect(keys.getByRole('list', { name: 'Keys' }).getByRole('listitem')).toHaveCount(3);
    await shot(page, 'passkey-own-keys-add-keys.png');

    await keys.getByRole('button', { name: 'Add wallet', exact: true }).click();
    const proof = page.getByTestId('multisig-add-proof');
    await expect(proof).toContainText('Another wallet account uses this wallet.');
    await expect(proof.getByRole('button', { name: 'Confirm with this wallet' })).toHaveCount(0);
    await expect(proof.getByRole('button', { name: 'Confirm with a BitBox02' })).toBeEnabled();
    await shot(page, 'passkey-own-keys-second-proof.png');
  });

  test('shows a wallet that can send', async ({ page }) => {
    const view = await openKeySet(page, SHARED);
    await expect(view.getByTestId('multisig-spendable')).toHaveText('0.0015 BTC');
    await expect(view.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
    await shotBoth(page, 'passkey-own-keys-wallet');
  });

  test('asks for the proof of a key in place of Send', async ({ page }) => {
    const view = await openKeySet(page, { ...SHARED, ...UNBOUND });
    await expect(view.getByRole('button', { name: 'Confirm with this wallet' })).toBeVisible();
    await expect(view.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-own-keys-wallet-unconfirmed.png');
  });

  test('offers a prepared payment with Discard in place of Send', async ({ page }) => {
    const view = await openKeySet(page, {
      ...SHARED,
      spendable: 0,
      prepared: [
        {
          preparedId: PREPARED_ID,
          expiresAt: '2099-01-01T00:00:00.000Z',
          destination: SEND_DESTINATION,
          amount: SEND_AMOUNT,
          fee: 378,
        },
      ],
    });
    await expect(view.getByRole('region', { name: 'Prepared payment' })).toBeVisible();
    await expect(view.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-own-keys-wallet-prepared.png');
  });

  test('says why nothing can be sent while the coins are not confirmed', async ({ page }) => {
    const total = SHARED.balance.total;
    const view = await openKeySet(page, {
      ...SHARED,
      spendable: 0,
      balance: { confirmed: 0, unconfirmed: total, total },
    });
    await expect(view.getByRole('note')).toContainText('Your coins cannot be sent yet');
    await expect(view.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-own-keys-wallet-unconfirmed-coins.png');
  });

  test('keeps the wallet on screen when it cannot be loaded again', async ({ page }) => {
    let failed = false;
    const view = await openKeySet(page, SHARED, { failed: () => failed });
    failed = true;
    await view.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'Your multisig wallets could not be loaded again. The data shown is older.',
    );
    await shot(page, 'passkey-own-keys-wallet-older.png');
  });

  for (const [name, view] of [
    ['wallet', undefined],
    ['receive', 'Receive'],
  ] as const) {
    test(`says that the data is being loaded again: ${name}`, async ({ page }) => {
      let pending = false;
      const wallet = await openKeySet(page, SHARED, { pending: () => pending });
      if (view) await wallet.getByRole('button', { name: view, exact: true }).click();
      pending = true;
      await reloadUnanswered(page);
      await shot(page, `passkey-own-keys-${name}-reloading.png`);
    });
  }

  test('says that a wallet just added could not be loaded, and that it is being loaded again', async ({ page }) => {
    let failed = false;
    let pending = false;
    const add = await openAdd(page, { failed: () => failed, pending: () => pending });
    const entry = await enterDescriptor(page, add, WITH_WALLET);
    await entry.getByRole('button', { name: 'Continue', exact: true }).click();
    failed = true;
    await page.getByTestId('multisig-add-keys').getByRole('button', { name: 'Add wallet', exact: true }).click();
    const own = page.getByTestId('passkey-ultra-own');
    await expect(own.getByRole('button', { name: 'Reload data' })).toBeEnabled();
    await expect(own.getByRole('alert')).toBeVisible();
    await shot(page, 'passkey-own-keys-wallet-not-loaded.png');

    pending = true;
    await reloadUnanswered(page);
    await expect(own.getByRole('alert')).toHaveCount(0);
    await shot(page, 'passkey-own-keys-wallet-not-loaded-reloading.png');
  });

  test('shows the next receive address with its check on a BitBox02', async ({ page }) => {
    const view = await openKeySet(page, SHARED);
    await view.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute(
      'aria-label',
      SHARED.addresses[1].address,
    );
    await expect(page.getByRole('button', { name: 'Check on BitBox02' })).toBeVisible();
    await shot(page, 'passkey-own-keys-receive.png');
  });

  test('shows the wallet sheet with the keys', async ({ page }) => {
    const view = await openKeySet(page, SHARED);
    await view.getByRole('button', { name: 'Wallet sheet', exact: true }).click();
    const sheet = page.getByTestId('multisig-sheet');
    await expect(sheet.getByTestId('multisig-text')).toHaveText(WITH_WALLET);
    await shot(page, 'passkey-own-keys-sheet.png');
  });

  test('asks before it removes a wallet, and says why a removal has to wait', async ({ page }) => {
    const view = await openKeySet(page, SHARED, { remove: refuse(409, 'WalletPaymentPending') });
    await view.getByRole('button', { name: 'Remove from this account', exact: true }).click();
    const remove = page.getByTestId('multisig-remove');
    await expect(remove).toContainText(`Remove Multisig wallet ${WITH_WALLET.slice(-8)} from this account?`);
    await shot(page, 'passkey-own-keys-remove.png');
    await remove.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(remove.getByRole('alert')).toHaveText(
      'A payment of this wallet is not final yet. Please try again later.',
    );
    await shot(page, 'passkey-own-keys-remove-pending.png');
  });

  test('shows the payment before any key signs, and waits for a BitBox02 once this wallet has signed', async ({
    page,
  }) => {
    const review = await openReview(page);
    await expect(review.getByRole('button', { name: 'Sign with two BitBox02 instead' })).toBeVisible();
    await shotBoth(page, 'passkey-own-keys-send-review');
    await page.setViewportSize(MOBILE);

    await review.getByRole('button', { name: 'Confirm and send' }).click();
    const signing = page.getByTestId('multisig-send-signing');
    await expect(signing).toContainText('1 of 2 signatures');
    await expect(signing.getByRole('button', { name: 'Connect BitBox02' })).toBeEnabled();
    await shot(page, 'passkey-own-keys-send-second-key.png');
  });

  test.describe('in a browser without device access', () => {
    test.use({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0' });

    test('says why no BitBox02 can connect', async ({ page }) => {
      await choose(page, 'Three BitBox02');
      const step = page.getByTestId('multisig-setup-keys');
      await expect(step.getByText(/^Firefox cannot connect to a hardware wallet\./)).toBeVisible();
      await expect(step.getByRole('button', { name: 'Connect BitBox02' })).toHaveCount(0);
      await shot(page, 'passkey-own-keys-unsupported.png');
    });
  });
});
