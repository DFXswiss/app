import { expect, imagesLoaded, test, type Locator, type Page, type Route } from './visual/fixtures';
import { waitForGlassRest } from './helpers/passkey-spec';
import {
  BITCOIN_ONLY,
  DESK_RECEIVED,
  DESK_SENT,
  SEND_DESTINATION,
  deskConfig,
  fulfillJson,
  installLoginRoutes,
  openDesk,
  openSettingsGroup,
  registerThroughGuidance,
  type WalletConfigFixture,
} from './helpers/passkey-wallet';

// Baselines of /wallet/hardware (switch hardwareWallets, on in test.json): the device selection and its guides, and the
// view of a device account with Receive, Send and the removal. Every state is listed in e2e/visual/passkey-catalog.json.
// A password wallet and an e-mail wallet show the same screens, so each state has one shot.
//
// The answers of wallet-api are fixtures: no wallet-api derived the addresses or counted the balance. No device is
// connected; for the states of a connect the browser's device chooser is replaced by one nobody answers or everybody
// closes. The states that need a device (pairing, a connected device, the check of an address, the review of a payment
// and its confirmation) are in the catalog as unreachable; e2e-stack/specs/hardware-account*.spec.ts reach them with
// the firmware simulators.
test.describe.configure({ mode: 'parallel' });

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 720 };

const NOT_AVAILABLE = 'Hardware wallets are not available for this wallet right now.';

// wallet-api with the functions of the page; without `walletManagement` the page offers nothing.
const HARDWARE_CONFIG: WalletConfigFixture = {
  ...BITCOIN_ONLY,
  features: { ...BITCOIN_ONLY.features, walletManagement: true, hardwareWallets: true },
};

const TPUB =
  'tpubDC8msFGeGuwnKG9Upg7DM2b4DaRqg3CUZa5g8v2SRQ6K4NSkxUgd7HsL2XVWbVm39yBA4LAxysQAm397zwQSQoQgewGiYZqrA9DsP4zbQ1M';
// The first receive addresses of this key on regtest: the page derives each one itself and shows no other.
const ADDRESSES = [
  'bcrt1q6rz28mcfaxtmd6v789l9rrlrusdprr9pz3cppk',
  'bcrt1qd7spv5q28348xl4myc8zmh983w5jx32cs707jh',
  'bcrt1qxdyjf6h5d6qxap4n2dap97q4j5ps6ua8jkxz0z',
];
const LEGACY_ADDRESS = 'mzYpQmSAGYWWyTLiLGbGaG8T3rHdjNcV11';

function address(index: number, used: boolean) {
  return {
    blockchain: 'BitcoinRegtest',
    address: ADDRESSES[index],
    scriptType: 'wpkh',
    descriptor: null,
    chain: 0,
    index,
    syncing: false,
    used,
  };
}

// A device account of one BitBox02 as `GET wallet/wallets?kind=xpub&blockchain=BitcoinRegtest` answers it: its key is
// confirmed for this wallet account, and its first receive address was used.
const DEVICE_ACCOUNT = {
  id: '0b7c2d4e-5f60-4a1b-9c2d-3e4f5a6b7c8d',
  kind: 'xpub',
  createdAt: '2026-12-01T10:00:00.000Z',
  blockchains: ['BitcoinRegtest'],
  watchOnly: false,
  spendableScriptTypes: ['wpkh'],
  readOnlyReason: null,
  syncState: 'synced',
  descriptor: `wpkh([f23a9c01/84h/1h/0h]${TPUB}/<0;1>/*)`,
  descriptors: [],
  addresses: [address(0, true), address(1, false)],
  receive: { index: 1, address: ADDRESSES[1] },
  receiveMissing: null,
  device: { bound: true },
  secret: null,
};
type DeviceAccount = Omit<
  Partial<typeof DEVICE_ACCOUNT>,
  'receive' | 'receiveMissing' | 'device' | 'readOnlyReason'
> & {
  receive?: { index: number; address: string } | null;
  receiveMissing?: string | null;
  device?: { bound: boolean };
  readOnlyReason?: string | null;
};
// The same account before its key is confirmed.
const WATCH_ONLY: DeviceAccount = { watchOnly: true, readOnlyReason: 'WatchOnly', device: { bound: false } };

const ACCOUNT = {
  blockchain: 'BitcoinRegtest',
  tipHeight: 210,
  balance: { confirmed: 99718, unconfirmed: 0, total: 99718 },
  addresses: [],
  utxos: [],
  history: [DESK_SENT, DESK_RECEIVED],
  historyLimit: 50,
  historyComplete: true,
};

interface HardwareAnswers {
  config?: WalletConfigFixture;
  // The changes to DEVICE_ACCOUNT; a function is asked at every read of the list.
  wallet?: DeviceAccount | (() => DeviceAccount);
  list?: (route: Route) => Promise<void>;
  // The account view of the device account.
  account?: (route: Route) => Promise<void>;
  remove?: (route: Route) => Promise<void>;
}

// The page sends its filter as a query, so the route takes the path with or without one.
async function installHardwareRoutes(page: Page, answers: HardwareAnswers): Promise<void> {
  const { wallet = {} } = answers;
  await page.route(/\/v1\/wallet\/wallets(\?.*)?$/, (route) =>
    answers.list
      ? answers.list(route)
      : fulfillJson(route, { items: [{ ...DEVICE_ACCOUNT, ...(typeof wallet === 'function' ? wallet() : wallet) }] }),
  );
  await page.route(
    (url) => url.pathname.endsWith('/bitcoin/BitcoinRegtest/account'),
    async (route) => {
      // The account of the open wallet itself is asked for by its addresses, a device account by its `importId`.
      if (!(route.request().postData() ?? '').includes(DEVICE_ACCOUNT.id)) return route.fallback();
      await (answers.account ? answers.account(route) : fulfillJson(route, ACCOUNT));
    },
  );
  await page.route(
    (url) => url.pathname.endsWith(`/v1/wallet/wallets/${DEVICE_ACCOUNT.id}/delete`),
    (route) => (answers.remove ? answers.remove(route) : fulfillJson(route, {})),
  );
}

// Settings › Security › Hardware wallets of an open wallet.
async function openHardware(page: Page, answers: HardwareAnswers = {}): Promise<void> {
  await page.setViewportSize(MOBILE);
  await openDesk(page, 'unlocked', true, { config: answers.config ?? HARDWARE_CONFIG });
  await registerThroughGuidance(page);
  await expect(page.getByText('Received Bitcoin', { exact: true })).toHaveClass('sr-only');
  await installHardwareRoutes(page, answers);
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Security');
  await page.getByRole('button', { name: /Hardware wallets/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Hardware wallets' })).toBeVisible();
}

async function openAccount(page: Page, answers: HardwareAnswers = {}): Promise<void> {
  await openHardware(page, answers);
  await page.locator('button[data-hardware-account]').click();
  await expect(page.locator('div[data-hardware-account]')).toBeVisible();
}

async function openReceive(page: Page, answers: HardwareAnswers = {}): Promise<void> {
  await openAccount(page, answers);
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible();
}

async function expectAddress(page: Page, shown: string): Promise<void> {
  await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', shown);
}

// Send of the account with its recipient: the glass design opens on one form with the amount and the address.
async function openSendAmount(page: Page): Promise<Locator> {
  await openAccount(page);
  await expect(page.getByTestId('hardware-balance')).toBeVisible();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const form = page.getByTestId('passkey-send-form');
  await form.getByRole('textbox', { name: 'Bitcoin address', exact: true }).fill(SEND_DESTINATION);
  await expect(form.getByTestId('passkey-send-recipient')).toBeVisible();
  return form;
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

// The device logos are pictures of the app: each shot waits until they are loaded and decoded.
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

// A visitor without an open wallet, with the config of wallet-api the page asks for.
async function openClosed(page: Page, config: WalletConfigFixture): Promise<void> {
  await page.setViewportSize(MOBILE);
  await installLoginRoutes(page);
  await page.route('**/v1/wallet/config', (route) => fulfillJson(route, deskConfig(config)));
  await page.goto('/wallet/hardware?lang=en');
}

test.describe('Hardware wallets', () => {
  test('shows the device selection before the wallet is open', async ({ page }) => {
    await openClosed(page, HARDWARE_CONFIG);
    await expect(page.getByText('Open your wallet first to add a hardware wallet.', { exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Devices' }).getByRole('button')).toHaveCount(3);
    await shotBoth(page, 'passkey-hardware-closed');
  });

  test('offers no device where wallet-api has no wallet management', async ({ page }) => {
    await openHardware(page, { config: BITCOIN_ONLY });
    await expect(page.getByText(NOT_AVAILABLE, { exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Devices' })).toHaveCount(0);
    await shot(page, 'passkey-hardware-not-available.png');
  });

  test('opens the hardware wallets of an open wallet from the settings, with its device accounts', async ({ page }) => {
    await openHardware(page);
    await expect(page.getByRole('region', { name: 'Your hardware wallet accounts' })).toBeVisible();
    await expect(page.getByText('Bitcoin account f23a9c01', { exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Devices' }).getByRole('button')).toHaveCount(3);
    await shotBoth(page, 'passkey-hardware-open');
  });

  test('guides through connecting the chosen device, and Back returns to the selection', async ({ page }) => {
    await openHardware(page);
    await expect(page.getByText('Bitcoin account f23a9c01', { exact: true })).toBeVisible();

    for (const [device, file] of [
      ['Ledger', 'passkey-hardware-guide-ledger'],
      ['Trezor', 'passkey-hardware-guide-trezor'],
      ['BitBox02', 'passkey-hardware-guide-bitbox'],
    ]) {
      await page.getByRole('group', { name: 'Devices' }).getByRole('button', { name: device }).click();
      const guide = page.getByRole('region', { name: `Connect your ${device}` });
      await expect(guide.getByRole('list', { name: 'Steps' }).getByRole('listitem').first()).toHaveText(
        `Connect your ${device} with your computer`,
      );
      await expect(guide.getByRole('button', { name: `Connect ${device} with USB` })).toBeVisible();
      if (device === 'Ledger') {
        await shotBoth(page, file);
        await page.setViewportSize(MOBILE);
      } else await shot(page, `${file}.png`);
      await page.getByRole('button', { name: 'Back' }).click();
      await expect(page.getByRole('group', { name: 'Devices' })).toBeVisible();
    }
    // Back from the selection leaves the page for the settings of the wallet.
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet(\?|$)/);
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  });

  test('says when the device accounts cannot be loaded', async ({ page }) => {
    await openHardware(page, {
      list: (route) => fulfillJson(route, { statusCode: 500, code: 'InternalError', message: 'Failed' }, 500),
    });
    await expect(
      page.getByText('Your hardware wallet accounts could not be loaded. Try again later.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-hardware-load-error.png');
  });

  test('waits for the device the visitor connects', async ({ page }) => {
    await replaceDeviceChooser(page, 'open');
    await openHardware(page);
    await page.getByRole('group', { name: 'Devices' }).getByRole('button', { name: 'BitBox02' }).click();
    await page.getByRole('button', { name: 'Connect BitBox02 with USB' }).click();
    await expect(
      page.getByText('Unlock your device, open the Bitcoin app and confirm on the device.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-hardware-connecting.png');
  });

  test('says when the visitor closed the device chooser', async ({ page }) => {
    await replaceDeviceChooser(page, 'closed');
    await openHardware(page);
    await page.getByRole('group', { name: 'Devices' }).getByRole('button', { name: 'BitBox02' }).click();
    await page.getByRole('button', { name: 'Connect BitBox02 with USB' }).click();
    await expect(page.getByRole('region', { name: 'Connect your BitBox02' }).getByRole('alert')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connect BitBox02 with USB' })).toBeEnabled();
    await shot(page, 'passkey-hardware-connect-error.png');
  });

  test('shows the balance and the history of a device account that can send', async ({ page }) => {
    await openAccount(page);
    await expect(page.getByTestId('hardware-balance')).toHaveText('0.00099718 BTC');
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
    await shotBoth(page, 'passkey-hardware-account');
  });

  test('offers no send for an account whose key is not confirmed', async ({ page }) => {
    await openAccount(page, { wallet: WATCH_ONLY });
    await expect(page.getByTestId('hardware-balance')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-hardware-account-watch-only.png');
  });

  test('says when wallet-api watches no more addresses for the account', async ({ page }) => {
    await openAccount(page, {
      wallet: WATCH_ONLY,
      account: (route) =>
        fulfillJson(route, { statusCode: 409, code: 'TooManyAddresses', message: 'TooManyAddresses' }, 409),
    });
    await expect(page.getByRole('region', { name: 'Balance' }).getByRole('status')).toContainText(
      'as many addresses as it can',
    );
    await shot(page, 'passkey-hardware-account-capped.png');
  });

  test('says when the account cannot be loaded', async ({ page }) => {
    await openAccount(page, {
      account: (route) => fulfillJson(route, { statusCode: 500, code: 'InternalError', message: 'Failed' }, 500),
    });
    await expect(page.getByRole('region', { name: 'Balance' }).getByRole('alert')).toBeVisible();
    await shot(page, 'passkey-hardware-account-error.png');
  });

  test('shows nothing of the account offline', async ({ page }) => {
    await openAccount(page);
    await expect(page.getByTestId('hardware-balance')).toBeVisible();
    await page.context().setOffline(true);
    await expect(page.getByText('Your own-key wallets are not available offline.', { exact: true })).toBeVisible();
    await expect(page.getByTestId('hardware-balance')).toHaveCount(0);
    await shot(page, 'passkey-hardware-offline.png');
  });

  test('asks before it removes an account, and says why a removal has to wait', async ({ page }) => {
    await openAccount(page, {
      remove: (route) =>
        fulfillJson(route, { statusCode: 409, code: 'WalletPaymentPending', message: 'WalletPaymentPending' }, 409),
    });
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    await expect(page.getByText('Remove Bitcoin account f23a9c01 from this account?', { exact: true })).toBeVisible();
    await shot(page, 'passkey-hardware-remove.png');
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'A payment of this wallet is not final yet. Please try again later.',
    );
    await shot(page, 'passkey-hardware-remove-pending.png');
  });

  test('shows the next receive address, and the one after it once that was used', async ({ page }) => {
    let next = false;
    await openReceive(page, {
      wallet: () =>
        next
          ? {
              addresses: [address(0, true), address(1, true), address(2, false)],
              receive: { index: 2, address: ADDRESSES[2] },
            }
          : {},
    });
    await expectAddress(page, ADDRESSES[1]);
    await expect(page.getByRole('button', { name: 'Check on BitBox02' })).toBeVisible();
    await shotBoth(page, 'passkey-hardware-receive');
    await page.setViewportSize(MOBILE);

    next = true;
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expectAddress(page, ADDRESSES[2]);
    await expect(page.getByTestId('hardware-receive-moved')).toBeVisible();
    await shot(page, 'passkey-hardware-receive-moved.png');
  });

  test('says which device checks the address of an account that is not confirmed', async ({ page }) => {
    await openReceive(page, { wallet: WATCH_ONLY });
    await expectAddress(page, ADDRESSES[1]);
    await expect(page.getByRole('button', { name: /^Check / })).toHaveCount(0);
    await shot(page, 'passkey-hardware-receive-watch-only.png');
  });

  test('says when no device can check the address of an account', async ({ page }) => {
    await openReceive(page, {
      wallet: {
        ...WATCH_ONLY,
        device: undefined,
        descriptor: `pkh([f23a9c01/44h/1h/0h]${TPUB}/<0;1>/*)`,
        addresses: [],
        receive: { index: 0, address: LEGACY_ADDRESS },
      },
    });
    await expectAddress(page, LEGACY_ADDRESS);
    await expect(page.getByText('This address cannot be checked on a device here.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-hardware-receive-not-checkable.png');
  });

  test('says that an account is still read before it has an address', async ({ page }) => {
    await openReceive(page, {
      wallet: { ...WATCH_ONLY, syncState: 'syncing', addresses: [], receive: null, receiveMissing: 'scanning' },
    });
    await expect(page.getByTestId('hardware-receive-missing')).toHaveText(
      'This account has no address yet. Try again in a moment.',
    );
    await shot(page, 'passkey-hardware-receive-scanning.png');
  });

  // wallet-api holds an answer back: the page shows that the read still runs, and the visitor starts no second one.
  test('shows that the accounts are still loaded', async ({ page }) => {
    await openHardware(page, { list: () => new Promise<void>(() => undefined) });
    await expect(page.getByRole('button', { name: 'Loading…' })).toBeDisabled();
    await expect(page.getByRole('group', { name: 'Devices' }).getByRole('button')).toHaveCount(3);
    await shot(page, 'passkey-hardware-open-loading.png');
  });

  test('shows on the account that a reload still runs', async ({ page }) => {
    let held = false;
    await openAccount(page, {
      account: (route) => (held ? new Promise<void>(() => undefined) : fulfillJson(route, ACCOUNT)),
    });
    await expect(page.getByTestId('hardware-balance')).toBeVisible();
    held = true;
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByRole('button', { name: 'Reloading…' })).toBeDisabled();
    await shot(page, 'passkey-hardware-account-reloading.png');
  });

  test('shows on Receive that a reload still runs, and says when it failed', async ({ page }) => {
    let answer: 'given' | 'held' | 'failed' = 'given';
    let release: () => void = () => undefined;
    await openReceive(page, {
      list: async (route) => {
        if (answer === 'held') await new Promise<void>((resolve) => (release = resolve));
        await (answer === 'given'
          ? fulfillJson(route, {
              items: [
                {
                  ...DEVICE_ACCOUNT,
                  ...WATCH_ONLY,
                  syncState: 'syncing',
                  addresses: [],
                  receive: null,
                  receiveMissing: 'scanning',
                },
              ],
            })
          : fulfillJson(route, { statusCode: 500, code: 'InternalError', message: 'Failed' }, 500));
      },
    });
    await expect(page.getByTestId('hardware-receive-missing')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload data' })).toBeEnabled();
    answer = 'held';
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByRole('button', { name: 'Reloading…' })).toBeDisabled();
    await shot(page, 'passkey-hardware-receive-reloading.png');

    answer = 'failed';
    release();
    await expect(page.getByRole('alert')).toHaveText(
      'Your hardware wallet accounts could not be loaded. Try again later.',
    );
    await expect(page.getByRole('button', { name: 'Reload data' })).toBeEnabled();
    await shot(page, 'passkey-hardware-receive-load-error.png');
  });

  test('returns from Send to the account and says why once wallet-api no longer lets it send', async ({ page }) => {
    let withdrawn = false;
    await openAccount(page, { wallet: () => (withdrawn ? { spendableScriptTypes: [] } : {}) });
    await expect(page.getByTestId('hardware-balance')).toBeVisible();
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByTestId('passkey-send-form')).toBeVisible();

    withdrawn = true;
    // The visitor comes back to the window: the page loads the list again (passkey-live.ts).
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    // The send form has alert lines of its own, empty here: the overview has to be back before its sentence is read.
    await expect(page.getByTestId('passkey-send-form')).toHaveCount(0);
    await expect(page.getByTestId('hardware-balance')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveText('This account cannot send with your BitBox02 right now.');
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-hardware-account-send-withdrawn.png');
  });

  test('takes the amount of a payment of the device account', async ({ page }) => {
    await openSendAmount(page);
    await shotBoth(page, 'passkey-hardware-send-amount');
  });

  test('waits for the BitBox02 of the account before it prepares the payment', async ({ page }) => {
    await replaceDeviceChooser(page, 'open');
    const form = await openSendAmount(page);
    await form.getByRole('button', { name: 'Send everything' }).click();
    await form.getByRole('button', { name: 'Continue to review' }).click();
    await expect(
      page.getByText('Unlock your device, open the Bitcoin app and confirm on the device.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-hardware-send-connecting.png');
  });

  test.describe('in a browser without device access', () => {
    test.use({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0' });

    test('explains why no device can connect', async ({ page }) => {
      await openClosed(page, HARDWARE_CONFIG);
      await expect(
        page.getByRole('group', { name: 'Devices' }).getByText('Not available in this browser', { exact: true }),
      ).toHaveCount(3);
      await shot(page, 'passkey-hardware-unsupported.png');

      await page
        .getByRole('group', { name: 'Devices' })
        .getByRole('button', { name: /^Ledger/ })
        .click();
      await expect(
        page
          .getByRole('region', { name: 'Connect your Ledger' })
          .getByText('Firefox cannot connect to a hardware wallet. Open the wallet in Chrome, Edge or Brave.'),
      ).toBeVisible();
      await shot(page, 'passkey-hardware-unsupported-guide.png');
    });
  });
});
