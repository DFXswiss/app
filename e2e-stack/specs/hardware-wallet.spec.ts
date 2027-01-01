/**
 * Hardware wallets (Ledger, Trezor, BitBox02) beside an open wallet, against the real wallet-api of the harness
 * (compose.yml): the real frontend with the switch hardwareWallets of the run's set, wallet-api with its own Postgres,
 * and a wallet opened through a Chromium virtual authenticator.
 *
 * Owns no route: /wallet/hardware is claimed by auth.spec.ts (registry/auth-account.ts), which checks the page before a
 * wallet is open.
 *
 * Two pairs of page and wallet-api:
 * - the loc pair, whose wallet-api has `walletManagement` off: the page says that hardware wallets are not available,
 *   offers no device and asks wallet-api for no wallet (PW-OFF-012);
 * - the isolated loc build on DEV's profile (fixtures/device-account.ts), whose wallet-api has it on: the device
 *   selection with its guides, the Trezor and the BitBox02.
 * Every case reads the positions at runtime and follows them.
 *
 * Trezor: the real Trezor Connect 10 of the page's signer (src/hardware/device-transport.ts, coreMode `auto`) runs its
 * calls in Trezor Suite, the one part replaced (fixtures/trezor-suite.ts, as in trezor-suite.spec.ts):
 * - with Suite desktop, the stand-in answers the account key of a test seed (`getPublicKey` of m/84'/1'/0' for regtest,
 *   then of m/0' with `_v9_compat` for the master fingerprint) and the addresses of that account. wallet-api registers
 *   the key, the page shows the receive address wallet-api names, follows a payment to it, and compares the address the
 *   device answers for the same index (PW-HW-012);
 * - without Suite desktop, Connect falls back to Suite Web by itself, whose stand-in refuses the handshake of its
 *   bootstrap frame; the page shows that the device did not answer and sends wallet-api nothing.
 * The retry with coreMode `suite-web` after the browser refused the local network access
 * (`Browser_LocalNetworkPermissionMissing`) has no case: see docs/test-architecture.md, "The Trezor cases of the
 * hardware wallet page replace Trezor Suite and have no device".
 *
 * BitBox02: the maker's library in the page's signer talks to a firmware simulator of the maker (compose.yml,
 * bitbox02-a) through a `navigator.hid` whose reports the test process relays (fixtures/bitbox02-hid.ts). The page
 * pairs, reads the account key and sends it to wallet-api: proof 1 of the harness. What the account can do then is in
 * hardware-account.spec.ts and hardware-account-send.spec.ts. With a simulator whose firmware is below the lowest one
 * the wallet package supports (bitbox02-old) the page asks for the update and sends wallet-api no account key. In the
 * last case the relay holds a request of the connect back, as a device that waits for its user, and the visitor leaves
 * by loading the wallet's address: the device is free, and the page opened again connects it and registers its account
 * once.
 *
 * A Ledger has no emulator in the harness: its guide is checked, its connection is not (docs/hardware-wallets.md).
 * Nothing is planted but the payments of the regtest node, and no request to wallet-api is answered by the test.
 */

import type { Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { mnemonicFingerprint, regtestAccountTpub } from './fixtures/bip84';
import { PUBLISHED_TEST_MNEMONIC } from './fixtures/bitbox02-simulators';
import {
  ADDRESS_MOVED,
  connectWithUsb,
  DEVICE_FAILED,
  DeviceDesk,
  NOT_AVAILABLE,
  NodeAccount,
  ONLY_DEVICE_PROVES,
  SESSIONS,
  type Session,
} from './fixtures/device-account';
import { followSwitch, followWalletApiFeature } from './fixtures/follow-switch';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { WALLET_PASSWORD } from './fixtures/passkey-send-flow';
import {
  closeReopenedSettings,
  expectDesk,
  expectNoSettingsEntry,
  installPrfAuthenticator,
  loginWallet,
  openSettingsGroup,
  openWallet,
  registerPasswordWallet,
  registerWallet,
} from './fixtures/passkey-wallet';
import { passwordWalletOn } from './fixtures/password-wallet';
import { payTo } from './fixtures/regtest';
import { expectUnknownPage, expectWalletApiSideOff, recordRequests } from './fixtures/switch-off';
import {
  serveSuiteDesktop,
  serveSuiteWebRefusingHandshake,
  trezorBitcoinAddress,
  trezorMasterFingerprint,
  TREZOR_TEST_MNEMONIC,
} from './fixtures/trezor-suite';
import { setWalletApiReachable, walletApiFeatures } from './fixtures/wallet-api';
import { PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const DEVICES = ['Ledger', 'Trezor', 'BitBox02'] as const;
/** What the page shows for a BitBox02 whose firmware is below the lowest one the wallet package supports. */
const FIRMWARE_OUTDATED = 'Update the firmware of your BitBox02 in the BitBoxApp.';

/** The bodies of the registrations the page sends from now on. */
function recordRegistrations(page: Page): unknown[] {
  const bodies: unknown[] = [];
  page.on('request', (request: Request) => {
    if (request.method() !== 'POST' || new URL(request.url()).pathname !== '/v1/wallet/wallets/xpub') return;
    bodies.push(request.postDataJSON());
  });
  return bodies;
}

/** What wallet-api gets for the account of a seed: the public account key with its origin, never a private key. */
const registration = (fingerprint: string, mnemonic: string) => ({
  blockchain: 'BitcoinRegtest',
  extendedKey: `[${fingerprint}/84'/1'/0']${regtestAccountTpub(mnemonic)}`,
  scriptType: 'wpkh',
});

/** A new wallet of `session` on the loc pair; false where the password wallet is off there, after its own proof. */
async function openOnLoc(page: Page, session: Session): Promise<boolean> {
  if (session === 'password' && !(await passwordWalletOn(page, undefined, 'loc'))) return false;
  await installPrfAuthenticator(page, { prf: session === 'prf' });
  await openWallet(page);
  if (session === 'prf') await registerWallet(page, 'E2E hardware wallet');
  else await registerPasswordWallet(page, 'E2E hardware wallet', WALLET_PASSWORD);
  return true;
}

test.describe('Hardware wallets with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setWalletApiReachable(true, 'locdev');
  });

  for (const session of SESSIONS) {
    test(`PW-OFF-012: the hardware wallets of an open wallet follow walletManagement of wallet-api (${session})`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      if (!(await openOnLoc(page, session))) return;
      const requests = recordRequests(page, ['/v1/wallet/wallets']);
      if (!followSwitch('hardwareWallets')) {
        await expectNoSettingsEntry(page, [/^Hardware wallets/]);
        await expectUnknownPage(page, PASSKEY_PAGE_ORIGIN, '/wallet/hardware');
        expect(requests).toEqual([]);
        await expectWalletApiSideOff('hardwareWallets', 'loc');
        return;
      }
      const management = followWalletApiFeature(await walletApiFeatures(), 'walletManagement');
      await page.getByRole('button', { name: 'Settings' }).click();
      await openSettingsGroup(page, 'Security');
      await page.getByRole('button', { name: /^Hardware wallets/ }).click();
      await expect(page).toHaveURL(/\/wallet\/hardware(\?|$)/);
      await expect(page.getByRole('heading', { level: 1, name: 'Hardware wallets' })).toBeVisible({ timeout: 30_000 });
      const devices = page.getByRole('group', { name: 'Devices' });
      if (management) {
        await expect(devices).toBeVisible({ timeout: 30_000 });
        await expect(page.getByText(NOT_AVAILABLE)).toHaveCount(0);
        await expect.poll(() => requests).toContain('GET /v1/wallet/wallets');
      } else {
        await expect(page.getByText(NOT_AVAILABLE)).toBeVisible({ timeout: 30_000 });
        await expect(devices).toHaveCount(0);
        await expectWalletApiSideOff('hardwareWallets', 'loc');
      }
      await expect(page.getByRole('alert')).toHaveCount(0);
      await page.getByRole('button', { name: 'Back' }).click();
      // The glass design opens the settings again, which are closed.
      await closeReopenedSettings(page);
      await expectDesk(page);
      // Opening the page reads the wallet list at most; without the feature it asks for nothing at all.
      expect(new Set(requests)).toEqual(new Set(management ? ['GET /v1/wallet/wallets'] : []));
    });
  }

  test('an open wallet chooses among three devices, and each choice opens its guide', async ({ page }) => {
    test.setTimeout(180_000);
    const desk = await DeviceDesk.open(page, 'prf');
    if (!desk) return;
    // The page starts with the device selection; nothing connects before the visitor chooses a device.
    const devices = page.getByRole('group', { name: 'Devices' });
    for (const device of DEVICES) {
      await expect(devices.getByRole('button', { name: device, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('button', { name: connectWithUsb() })).toHaveCount(0);
    // Chromium reaches every device over USB (WebHID, WebUSB): each guide has the connect button, and Back returns.
    for (const device of DEVICES) {
      await desk.choose(device);
      await desk.back();
      await expect(devices).toBeVisible();
    }
    await expect(page.getByText('Open your wallet first to add a hardware wallet.')).toHaveCount(0);
    await desk.leave();
    // Opening the page reads the wallet list and registers nothing.
    expect(new Set(desk.requests)).toEqual(new Set(['GET /v1/wallet/wallets']));
  });

  for (const session of SESSIONS) {
    test(`PW-HW-012: a Trezor has its next receive address, compared with what the device answers, and no send (${session})`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      const suite = await serveSuiteDesktop(page);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      const sent = recordRegistrations(page);
      const wallet = await desk.register('Trezor');

      // Suite was asked for the regtest account key, then for the master fingerprint, and for nothing else; wallet-api
      // got exactly one registration.
      expect(suite.calls).toEqual([`getPublicKey m/84'/1'/0'`, `getPublicKey m/0'`]);
      const fingerprint = trezorMasterFingerprint().toString(16).padStart(8, '0');
      expect(sent).toEqual([registration(fingerprint, TREZOR_TEST_MNEMONIC)]);

      // No proof and no send for a Trezor.
      const without = async () => {
        for (const name of ['Send', 'Confirm with your BitBox02']) {
          await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
        }
      };
      await without();

      const node = await NodeAccount.watch(wallet.descriptor);
      const receives = wallet.receive !== undefined;
      test
        .info()
        .annotations.push({ type: 'switch', description: `wallet-api:wallets.receive=${receives ? 'on' : 'off'}` });
      await desk.openReceive();
      // Without the field the page shows the first address of the account and follows no payment.
      let index = 0;
      if (receives) {
        await desk.expectScannedHere(node);
        await payTo(await node.nextAddress(), 20_000);
        index = await node.nextIndex();
        await desk.expectAddress(node.address(0, index));
        await expect(page.getByTestId('hardware-receive-moved')).toHaveText(ADDRESS_MOVED);
      }
      const address = node.address(0, index);
      await desk.expectAddress(address);
      const path = `m/84'/1'/0'/0/${index}`;
      expect(trezorBitcoinAddress(path), 'the stand-in and the node derive the same address').toBe(address);

      await expect(page.getByText(ONLY_DEVICE_PROVES)).toBeVisible();
      await page.getByRole('button', { name: 'Check the address on the device' }).click();
      await expect(page.getByText('The device shows the same address.')).toBeVisible({ timeout: 60_000 });
      expect(suite.calls.slice(2)).toEqual([`getAddress ${path}`]);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await desk.back();
      await without();
      expect(desk.requests.filter((request) => request.includes('/device'))).toEqual([]);
    });
  }

  test('without Suite desktop, the refused Suite Web handshake is shown and nothing is sent to wallet-api', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // no Suite desktop: nothing answers 127.0.0.1:21335, so Connect falls back to Suite Web, which refuses
    const requested = await serveSuiteWebRefusingHandshake(page);
    const desk = await DeviceDesk.open(page, 'prf');
    if (!desk) return;

    const trezor = await desk.choose('Trezor');
    await trezor.getByRole('button', { name: connectWithUsb('Trezor') }).click();

    await expect(trezor.getByRole('alert')).toHaveText(DEVICE_FAILED, { timeout: 60_000 });
    expect(requested.some((url) => url.startsWith('https://suite.trezor.io/web/connect-popup/bootstrap.html'))).toBe(
      true,
    );
    // The device connects again after the error: the button is back.
    await expect(trezor.getByRole('button', { name: connectWithUsb('Trezor') })).toBeEnabled();
    expect(desk.requests.filter((request) => request.startsWith('POST '))).toEqual([]);
  });

  test('proof 1: a BitBox02 pairs with the page, and wallet-api registers its account key', async ({ page }) => {
    test.setTimeout(180_000);
    const desk = await DeviceDesk.open(page, 'prf');
    if (!desk) return;
    const sent = recordRegistrations(page);
    const display = desk.plugIn('a');
    await desk.register('BitBox02');

    const screens = await display.shown();
    console.log(`proof 1: ${JSON.stringify({ sent, screens })}`);
    // The device asked its user to compare the pairing code.
    expect(screens.filter(({ type }) => type === 'confirm').length).toBeGreaterThan(0);
    // Exactly one registration: the public account key the simulator's published test seed has, with its origin.
    expect(sent).toEqual([registration(mnemonicFingerprint(PUBLISHED_TEST_MNEMONIC), PUBLISHED_TEST_MNEMONIC)]);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a BitBox02 with a firmware below the lowest supported one shows that it needs the update and registers nothing', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const desk = await DeviceDesk.open(page, 'prf');
    if (!desk) return;
    const sent = recordRegistrations(page);
    desk.plugIn('old');

    const bitbox = await desk.choose('BitBox02');
    await bitbox.getByRole('button', { name: connectWithUsb('BitBox02') }).click();
    await expect(bitbox.getByRole('alert')).toHaveText(FIRMWARE_OUTDATED, { timeout: 60_000 });
    // The page connects again after the update: the button is back, and no account key went to wallet-api.
    await expect(bitbox.getByRole('button', { name: connectWithUsb('BitBox02') })).toBeEnabled();
    expect(sent).toEqual([]);
    expect(desk.requests.filter((request) => request.startsWith('POST '))).toEqual([]);
  });

  test('a BitBox02 left while a request waits at the device connects again, and its account key goes to wallet-api', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const desk = await DeviceDesk.open(page, 'prf');
    if (!desk) return;
    const sent = recordRegistrations(page);
    const { relay } = desk;
    desk.plugIn('a');

    // The device answers the first request of the connect; the next one waits there.
    const left = await desk.choose('BitBox02');
    const passedBefore = relay.passed;
    relay.hold(1);
    await left.getByRole('button', { name: connectWithUsb('BitBox02') }).click();
    await relay.requestHeld();
    expect(relay.passed).toBeGreaterThan(passedBefore);
    expect(relay.connected).toBe(true);
    await expect(left.getByRole('button', { name: connectWithUsb('BitBox02') })).toBeDisabled();

    // The visitor leaves by loading the wallet's address, which gives the request up: the device is free again, and
    // wallet-api got no account key.
    await page.goto(`${desk.origin}/wallet?lang=en`);
    await expect.poll(() => relay.connected, { timeout: 30_000 }).toBe(false);
    expect(sent).toEqual([]);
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

    // The same device connects on the page opened again, and wallet-api registers its account.
    await desk.openPage();
    await desk.register('BitBox02');

    // Exactly one registration over both visits: the public account key of the simulator's published test seed.
    expect(sent).toEqual([registration(mnemonicFingerprint(PUBLISHED_TEST_MNEMONIC), PUBLISHED_TEST_MNEMONIC)]);
    expect(desk.requests.filter((request) => request === 'POST /v1/wallet/wallets/xpub')).toHaveLength(1);
  });
});
