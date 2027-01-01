/**
 * Hardware wallets (Ledger, Trezor, BitBox02) beside the passkey wallet, against the real wallet-api of the harness
 * (compose.yml): the real frontend with the switch hardwareWallets of the run's set, wallet-api with its own Postgres,
 * and a real passkey wallet opened through a Chromium virtual authenticator (fixtures/passkey-wallet.ts).
 *
 * Owns no route: /wallet/hardware is claimed by auth.spec.ts (registry/auth-account.ts), which checks the page before
 * a wallet is open. This file covers the page of an open wallet.
 *
 * Covered: the visitor opens the hardware wallets from the settings of an open wallet; the pinned wallet-api client
 * (@dfx.swiss/react 1.12.0-beta.10) has the wallet management calls, so the page offers the devices this Chromium
 * reaches and asks wallet-api for its wallets (`GET wallet/wallets`) and nothing else; wallet-api's xpub wallets
 * (wallet-api#93) are merged. What wallet-api answers follows its feature `walletManagement`, read at runtime: while it
 * is on the list loads; while it is off wallet-api refuses the list (403 `WalletFeatureDisabled`) and the page says the
 * accounts could not be loaded. Back returns to the wallet.
 *
 * The page starts with the device selection; each chosen device opens its guide with the connect button, and Back
 * returns to the selection.
 *
 * Trezor: the visitor chooses the Trezor and connects it with "Connect with USB" in its guide. The real Trezor
 * Connect 10 of the page's signer (src/hardware/device-transport.ts, coreMode `auto`) runs its calls in Trezor Suite,
 * the one part replaced (fixtures/trezor-suite.ts, as in trezor-suite.spec.ts):
 * - with Suite desktop, the stand-in answers the account key of a test seed (`getPublicKey` of m/84'/1'/0' for
 *   regtest, then of m/0' with `_v9_compat` for the master fingerprint); the page sends wallet-api exactly one
 *   `POST wallet/wallets/xpub` with that key and its origin, and shows wallet-api's answer: with `walletManagement` on
 *   the listed account, with it off the refusal (403 `WalletFeatureDisabled`), "The account could not be added. Try
 *   again.";
 * - without Suite desktop, Connect falls back to Suite Web by itself, whose stand-in refuses the handshake of its
 *   bootstrap frame; the page shows that the device did not answer and sends wallet-api nothing.
 * The retry with coreMode `suite-web` after the browser refused the local network access
 * (`Browser_LocalNetworkPermissionMissing`) has no case: see docs/test-architecture.md, "The Trezor cases of the
 * hardware wallet page replace Trezor Suite and have no device".
 *
 * BitBox02: the maker's real library of the page's signer talks to a firmware simulator of the maker (compose.yml,
 * bitbox02-a) through a `navigator.hid` whose reports the test process relays (fixtures/bitbox02-hid.ts). The page
 * pairs, reads the account key and sends it to wallet-api as for the Trezor. This is proof 1 of
 * docs/own-key-wallets.md, section 8.2; the others are in bitbox02-simulator.spec.ts. With a simulator whose firmware is
 * below the lowest one the wallet package supports (bitbox02-old) the page asks for the update and sends wallet-api no
 * account key. In the last case the relay holds a request of the connect back, as a device that waits for its user, and
 * the visitor leaves by loading the wallet's address: the device is free, and the page opened again connects it and
 * sends its account key. The case leaves by a page load because the page closes a device only once its connect has
 * ended: left inside the app, it keeps the device until the waiting request is answered.
 *
 * Pending (test.fixme below) - see docs/hardware-wallets.md:
 * - a registered device account (its receive address and the address check on the device) needs `walletManagement`
 *   on in the wallet-api the harness runs; a Ledger also needs a device emulator in the harness;
 * - paying from a device account needs that device account as well: wallet-api#95 (prepared payments with BIP-32
 *   derivations, merged) is no help while no device account can be registered.
 * Nothing is planted, and no request to the API or wallet-api is answered by the test.
 */

import type { Locator, Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { mnemonicFingerprint, regtestAccountTpub } from './fixtures/bip84';
import { installBitBox02Hid } from './fixtures/bitbox02-hid';
import { Display, PUBLISHED_TEST_MNEMONIC, simulator } from './fixtures/bitbox02-simulators';
import { followSwitch, followWalletApiFeature } from './fixtures/follow-switch';
import {
  closeReopenedSettings,
  expectDesk,
  expectNoSettingsEntry,
  glassOn,
  installPrfAuthenticator,
  loginWallet,
  openSettingsGroup,
  openWallet,
  registerWallet,
} from './fixtures/passkey-wallet';
import { expectUnknownPage, expectWalletApiSideOff } from './fixtures/switch-off';
import { PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';
import {
  serveSuiteDesktop,
  serveSuiteWebRefusingHandshake,
  trezorMasterFingerprint,
  TREZOR_TEST_MNEMONIC,
} from './fixtures/trezor-suite';
import { setWalletApiReachable, walletApiFeatures } from './fixtures/wallet-api';

/** Records every wallet management request the page sends from now on, as `METHOD /path`, with the request. */
function recordWalletRequests(page: Page): { sent: string[]; requests: Request[] } {
  const recorded = { sent: [] as string[], requests: [] as Request[] };
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith('/v1/wallet/wallets')) return;
    recorded.sent.push(`${request.method()} ${pathname}`);
    recorded.requests.push(request);
  });
  return recorded;
}

const LIST_NOT_LOADED = 'Your hardware wallet accounts could not be loaded. Try again later.';

/**
 * Settings › Hardware wallets of the open wallet, with the answer of wallet-api to the wallet list. Which answer that is
 * follows wallet-api's feature `walletManagement`, read at runtime (followWalletApiFeature): while it is on the list
 * loads and the page shows no load error; while it is off wallet-api refuses the list (403 `WalletFeatureDisabled`)
 * and the page says the accounts could not be loaded. Returns that position.
 */
async function openHardwareWallets(page: Page): Promise<boolean> {
  const management = followWalletApiFeature(await walletApiFeatures(), 'walletManagement');
  const listed = page.waitForResponse(
    (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/wallet/wallets',
    { timeout: 60_000 },
  );
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Security');
  await page.getByRole('button', { name: /^Hardware wallets/ }).click();
  await expect(page).toHaveURL(/\/wallet\/hardware(\?|$)/);
  await expect(page.getByRole('heading', { level: 1, name: 'Hardware wallets' })).toBeVisible({ timeout: 30_000 });
  const list = await listed;
  const loadError = page.getByRole('alert').filter({ hasText: LIST_NOT_LOADED });
  if (management) {
    expect(list.status()).toBe(200);
    await expect(page.getByRole('group', { name: 'Devices' })).toBeVisible({ timeout: 30_000 });
    await expect(loadError).toHaveCount(0);
  } else {
    expect(list.status()).toBe(403);
    expect(((await list.json()) as { code?: string }).code).toBe('WalletFeatureDisabled');
    await expect(loadError).toBeVisible({ timeout: 30_000 });
  }
  return management;
}

/**
 * The name of the button that connects a device over USB. The glass design shows "USB" and names the device in it;
 * without a device this answers the name of any of them, for the page before one is chosen.
 */
function connectWithUsb(device?: string): string | RegExp {
  if (!glassOn()) return 'Connect with USB';
  return device ? `Connect ${device} with USB` : /^Connect .+ with USB$/;
}

/** Chooses a device in the selection; answers its guide, which holds the connect button and its answers. */
async function chooseDevice(page: Page, device: 'Trezor' | 'BitBox02'): Promise<Locator> {
  await page.getByRole('group', { name: 'Devices' }).getByRole('button', { name: device, exact: true }).click();
  const guide = page.getByRole('region', { name: `Connect your ${device}` });
  await expect(guide.getByRole('button', { name: connectWithUsb(device) })).toBeVisible();
  return guide;
}

const isXpubPost = (request: Request) =>
  request.method() === 'POST' && new URL(request.url()).pathname === '/v1/wallet/wallets/xpub';

/**
 * The switch hardwareWallets in the set of the run (fixtures/follow-switch.ts). Off, the hardware wallets are
 * unreachable from the open wallet: Settings has no entry, /wallet/hardware shows what the app shows for a path it does
 * not know, the page asks wallet-api for no wallet, and wallet-api refuses the wallet list where its own switch is off.
 * Returns whether the case goes on with the function.
 */
async function hardwareWalletsOn(page: Page): Promise<boolean> {
  if (followSwitch('hardwareWallets')) return true;
  const { sent } = recordWalletRequests(page);
  await expectNoSettingsEntry(page, [/^Hardware wallets/]);
  await expectUnknownPage(page, PASSKEY_PAGE_ORIGIN, '/wallet/hardware');
  expect(sent).toEqual([]);
  await expectWalletApiSideOff('hardwareWallets', 'loc');
  return false;
}

test.describe('Hardware wallets with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
  });

  test('an open wallet opens the hardware wallets from its settings and asks wallet-api only for its wallets', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E hardware wallet');
    if (!(await hardwareWalletsOn(page))) return;

    // Every wallet management request the page makes from here on: opening the page reads the wallet list and
    // registers nothing.
    const { sent: walletRequests } = recordWalletRequests(page);

    await openHardwareWallets(page);

    // The page starts with the device selection; nothing connects before the visitor chooses a device.
    const devices = page.getByRole('group', { name: 'Devices' });
    for (const device of ['Ledger', 'Trezor', 'BitBox02']) {
      await expect(devices.getByRole('button', { name: device, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('button', { name: connectWithUsb() })).toHaveCount(0);
    // Chromium reaches every device over USB (WebHID, WebUSB): each chosen device gets its guide with the connect
    // button, and Back returns to the selection.
    for (const device of ['Ledger', 'Trezor', 'BitBox02']) {
      await devices.getByRole('button', { name: device, exact: true }).click();
      const guide = page.getByRole('region', { name: `Connect your ${device}` });
      await expect(guide.getByRole('button', { name: connectWithUsb(device) })).toBeVisible();
      await page.getByRole('button', { name: 'Back' }).click();
      await expect(devices).toBeVisible();
    }
    await expect(page.getByText('Hardware wallets are not available in this version of the wallet yet.')).toHaveCount(
      0,
    );
    // The wallet is open, so the page does not send the visitor to open it.
    await expect(page.getByText('Open your wallet first to add a hardware wallet.')).toHaveCount(0);

    await page.getByRole('button', { name: 'Back' }).click();
    // The glass design opens the settings again, which are closed.
    await closeReopenedSettings(page);
    await expectDesk(page);
    expect(walletRequests.length).toBeGreaterThan(0);
    expect(new Set(walletRequests)).toEqual(new Set(['GET /v1/wallet/wallets']));
  });

  test('a Trezor connects through Trezor Suite, its account key goes to wallet-api as an xpub wallet and the answer is shown', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const suite = await serveSuiteDesktop(page);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E Trezor wallet');
    if (!(await hardwareWalletsOn(page))) return;

    const management = await openHardwareWallets(page);
    const { sent, requests } = recordWalletRequests(page);

    const trezor = await chooseDevice(page, 'Trezor');
    const answered = page.waitForResponse((response) => isXpubPost(response.request()), { timeout: 60_000 });
    await trezor.getByRole('button', { name: connectWithUsb('Trezor') }).click();

    // wallet-api's answer to the registration follows its feature walletManagement (read in openHardwareWallets):
    // while it is on it stores the xpub wallet and the page lists the account; while it is off it refuses it.
    const response = await answered;
    if (management) {
      expect(response.ok()).toBe(true);
      await expect(trezor.getByRole('alert')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Your hardware wallet accounts' })).toBeVisible({
        timeout: 30_000,
      });
    } else {
      expect(response.status()).toBe(403);
      expect(((await response.json()) as { code?: string }).code).toBe('WalletFeatureDisabled');
      await expect(trezor.getByRole('alert')).toHaveText('The account could not be added. Try again.', {
        timeout: 30_000,
      });
      await expect(page.getByRole('heading', { name: 'Your hardware wallet accounts' })).toHaveCount(0);
    }

    // Suite was asked for the regtest account key, then for the master fingerprint, and for nothing else.
    expect(suite.calls).toEqual([`getPublicKey m/84'/1'/0'`, `getPublicKey m/0'`]);
    // The page sent exactly one registration: the public account key with its origin, never a private key.
    const fingerprint = trezorMasterFingerprint().toString(16).padStart(8, '0');
    const posts = requests.filter(isXpubPost);
    expect(posts).toHaveLength(1);
    expect(posts[0].postDataJSON()).toEqual({
      blockchain: 'BitcoinRegtest',
      extendedKey: `[${fingerprint}/84'/1'/0']${regtestAccountTpub(TREZOR_TEST_MNEMONIC)}`,
      scriptType: 'wpkh',
    });
    // Besides it, at most the wallet list again.
    expect(sent.filter((request) => request !== 'GET /v1/wallet/wallets')).toEqual(['POST /v1/wallet/wallets/xpub']);
  });

  test('without Suite desktop, the refused Suite Web handshake is shown and nothing is sent to wallet-api', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // no Suite desktop: nothing answers 127.0.0.1:21335, so Connect falls back to Suite Web, which refuses
    const requested = await serveSuiteWebRefusingHandshake(page);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E Trezor Suite Web wallet');
    if (!(await hardwareWalletsOn(page))) return;

    await openHardwareWallets(page);
    const { sent } = recordWalletRequests(page);

    const trezor = await chooseDevice(page, 'Trezor');
    await trezor.getByRole('button', { name: connectWithUsb('Trezor') }).click();

    await expect(trezor.getByRole('alert')).toHaveText(
      'The device did not answer. Unlock it, open the Bitcoin app and try again.',
      { timeout: 60_000 },
    );
    expect(requested.some((url) => url.startsWith('https://suite.trezor.io/web/connect-popup/bootstrap.html'))).toBe(
      true,
    );
    // The device connects again after the error: the button is back.
    await expect(trezor.getByRole('button', { name: connectWithUsb('Trezor') })).toBeEnabled();
    expect(sent.filter((request) => request.startsWith('POST '))).toEqual([]);
  });

  test('a BitBox02 pairs with the page, its account key goes to wallet-api as an xpub wallet and the answer is shown', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const relay = await installBitBox02Hid(page);
    relay.plugIn(simulator('a'));
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E BitBox02 wallet');
    if (!(await hardwareWalletsOn(page))) return;

    const management = await openHardwareWallets(page);
    const { sent, requests } = recordWalletRequests(page);
    const display = new Display('a');

    const bitbox = await chooseDevice(page, 'BitBox02');
    const answered = page.waitForResponse((response) => isXpubPost(response.request()), { timeout: 60_000 });
    await bitbox.getByRole('button', { name: connectWithUsb('BitBox02') }).click();

    // wallet-api's answer follows its feature walletManagement, as for the Trezor above.
    const response = await answered;
    if (management) {
      expect(response.ok()).toBe(true);
      await expect(bitbox.getByRole('alert')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Your hardware wallet accounts' })).toBeVisible({
        timeout: 30_000,
      });
    } else {
      expect(response.status()).toBe(403);
      expect(((await response.json()) as { code?: string }).code).toBe('WalletFeatureDisabled');
      await expect(bitbox.getByRole('alert')).toHaveText('The account could not be added. Try again.', {
        timeout: 30_000,
      });
      await expect(page.getByRole('heading', { name: 'Your hardware wallet accounts' })).toHaveCount(0);
    }

    const posts = requests.filter(isXpubPost);
    const screens = await display.shown();
    console.log(`proof 1: ${JSON.stringify({ sent: posts.map((post) => post.postDataJSON()), screens })}`);
    // The device asked its user to compare the pairing code.
    expect(screens.filter(({ type }) => type === 'confirm').length).toBeGreaterThan(0);
    // Exactly one registration: the public account key the simulator's published test seed has, with its origin.
    expect(posts).toHaveLength(1);
    expect(posts[0].postDataJSON()).toEqual({
      blockchain: 'BitcoinRegtest',
      extendedKey: `[${mnemonicFingerprint(PUBLISHED_TEST_MNEMONIC)}/84'/1'/0']${regtestAccountTpub(PUBLISHED_TEST_MNEMONIC)}`,
      scriptType: 'wpkh',
    });
    expect(sent.filter((request) => request !== 'GET /v1/wallet/wallets')).toEqual(['POST /v1/wallet/wallets/xpub']);
  });

  test('a BitBox02 with a firmware below the lowest supported one shows that it needs the update and registers nothing', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const relay = await installBitBox02Hid(page);
    relay.plugIn(simulator('old'));
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E BitBox02 old firmware');
    if (!(await hardwareWalletsOn(page))) return;

    await openHardwareWallets(page);
    const { sent } = recordWalletRequests(page);

    const bitbox = await chooseDevice(page, 'BitBox02');
    await bitbox.getByRole('button', { name: connectWithUsb('BitBox02') }).click();
    await expect(bitbox.getByRole('alert')).toHaveText(
      'The firmware of this BitBox02 is too old. Update it in the BitBoxApp and try again.',
      { timeout: 60_000 },
    );
    // The page connects again after the update: the button is back, and no account key went to wallet-api.
    await expect(bitbox.getByRole('button', { name: connectWithUsb('BitBox02') })).toBeEnabled();
    await expect(page.getByRole('heading', { name: 'Your hardware wallet accounts' })).toHaveCount(0);
    expect(sent.filter((request) => request.startsWith('POST '))).toEqual([]);
  });

  test('a BitBox02 left while a request waits at the device connects again, and its account key goes to wallet-api', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const relay = await installBitBox02Hid(page);
    relay.plugIn(simulator('a'));
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E BitBox02 left waiting');
    if (!(await hardwareWalletsOn(page))) return;

    await openHardwareWallets(page);
    const { sent, requests } = recordWalletRequests(page);

    // The device answers the first request of the connect; the next one waits there.
    const left = await chooseDevice(page, 'BitBox02');
    const passedBefore = relay.passed;
    relay.hold(1);
    await left.getByRole('button', { name: connectWithUsb('BitBox02') }).click();
    await relay.requestHeld();
    expect(relay.passed).toBeGreaterThan(passedBefore);
    expect(relay.connected).toBe(true);
    await expect(left.getByRole('button', { name: connectWithUsb('BitBox02') })).toBeDisabled();

    // The visitor leaves by loading the wallet's address, which gives the request up: the device is free again, and
    // wallet-api got no account key.
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);
    await expect.poll(() => relay.connected, { timeout: 30_000 }).toBe(false);
    expect(requests.filter(isXpubPost)).toEqual([]);
    // The relay dropped the held request with the connection; from here on it passes what the page sends.
    relay.release();

    // The wallet asks for the passkey again unless the switches of the run keep it open.
    const login = page.getByRole('button', { name: 'Log in' });
    await login
      .or(page.getByRole('button', { name: 'Settings' }))
      .first()
      .waitFor({ timeout: 60_000 });
    if (await login.first().isVisible()) await loginWallet(page);
    await expectDesk(page);

    // The same device connects on the page opened again; wallet-api's answer follows walletManagement, as above.
    const management = await openHardwareWallets(page);
    const bitbox = await chooseDevice(page, 'BitBox02');
    const answered = page.waitForResponse((response) => isXpubPost(response.request()), { timeout: 60_000 });
    await bitbox.getByRole('button', { name: connectWithUsb('BitBox02') }).click();
    const response = await answered;
    if (management) {
      expect(response.ok()).toBe(true);
      await expect(page.getByRole('heading', { name: 'Your hardware wallet accounts' })).toBeVisible({
        timeout: 30_000,
      });
    } else {
      expect(response.status()).toBe(403);
      expect(((await response.json()) as { code?: string }).code).toBe('WalletFeatureDisabled');
    }

    // Exactly one registration over both visits: the public account key of the simulator's published test seed.
    expect(requests.filter(isXpubPost).map((post) => post.postDataJSON())).toEqual([
      {
        blockchain: 'BitcoinRegtest',
        extendedKey: `[${mnemonicFingerprint(PUBLISHED_TEST_MNEMONIC)}/84'/1'/0']${regtestAccountTpub(PUBLISHED_TEST_MNEMONIC)}`,
        scriptType: 'wpkh',
      },
    ]);
    expect(sent.filter((request) => request !== 'GET /v1/wallet/wallets')).toEqual(['POST /v1/wallet/wallets/xpub']);
  });

  test.fixme('a device account is registered with wallet-api as an xpub wallet and its receive address checked on the device', async () => {
    // Pending on `walletManagement` on in the wallet-api the harness runs (xpub wallets of wallet-api#93 are merged);
    // for a Ledger also on a device emulator in the harness for its signer of @dfx.swiss/wallet/hardware.
    // The case: open the wallet, Settings > Hardware wallets, connect the device, check that wallet-api stores the
    // account key with its origin (and no private key), that the page shows the receive address wallet-api derived,
    // and that the device shows the same one.
  });

  test.fixme('a payment from a device account is prepared by wallet-api, signed on the device and sent', async () => {
    // Pending on the case above (`walletManagement` in the harness); wallet-api#95 (prepared
    // payments with BIP-32 derivations for an xpub wallet) is merged.
    // The case: fund the device account on regtest, send from it, check that wallet-api's outbox holds the
    // transaction the device signed, that the sync service broadcast it, and that it confirms.
  });
});
