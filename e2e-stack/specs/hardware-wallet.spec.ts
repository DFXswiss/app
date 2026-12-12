/**
 * Hardware wallets (Ledger, Trezor, BitBox02) beside the passkey wallet, against the real wallet-api of the harness
 * (compose.yml): the real frontend with the switch hardwareWallets on (loc.json), wallet-api with its own Postgres,
 * and a real passkey wallet opened through a Chromium virtual authenticator (fixtures/passkey-wallet.ts).
 *
 * Owns no route: /wallet/hardware is claimed by auth.spec.ts (registry/auth-account.ts), which checks the page before
 * a wallet is open. This file covers the page of an open wallet.
 *
 * Covered: the visitor opens the hardware wallets from the settings of an open wallet; the pinned wallet-api client
 * (@dfx.swiss/react 1.12.0-beta.10) has the wallet management calls, so the page offers the devices this Chromium
 * reaches and asks wallet-api for its wallets (`GET wallet/wallets`) and nothing else; wallet-api's xpub wallets
 * (wallet-api#93) are merged, but the harness runs wallet-api in its local environment (ENVIRONMENT=loc, compose.yml),
 * whose switch `walletManagement` is off, so wallet-api refuses the list (403 `WalletFeatureDisabled`) and the page
 * says the accounts could not be loaded; Back returns to the wallet.
 *
 * Pending (test.fixme below) - see docs/hardware-wallets.md:
 * - registering a device account needs `walletManagement` on in the wallet-api the harness runs and a device emulator
 *   in the harness for the signer of @dfx.swiss/wallet/hardware;
 * - paying from a device account needs that device account as well: wallet-api#95 (prepared payments with BIP-32
 *   derivations, merged) is no help while no device account can be registered and no device can sign in the harness.
 * Nothing is planted and no request is answered by the test.
 */

import { expect, test } from './fixtures';
import { expectDesk, installPrfAuthenticator, openWallet, registerWallet } from './fixtures/passkey-wallet';
import { setWalletApiReachable } from './fixtures/wallet-api';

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

    // Every wallet management request the page makes from here on: opening the page reads the wallet list and
    // registers nothing.
    const walletRequests: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith('/v1/wallet/wallets')) walletRequests.push(`${request.method()} ${pathname}`);
    });

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /^Hardware wallets/ }).click();
    await expect(page).toHaveURL(/\/wallet\/hardware(\?|$)/);
    await expect(page.getByRole('heading', { level: 1, name: 'Hardware wallets' })).toBeVisible({ timeout: 30_000 });

    // The page starts with the device selection; nothing connects before the visitor chooses a device.
    const devices = page.getByRole('group', { name: 'Devices' });
    for (const device of ['Ledger', 'Trezor', 'BitBox02']) {
      await expect(devices.getByRole('button', { name: device, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('button', { name: 'Connect with USB' })).toHaveCount(0);
    // Chromium reaches every device over USB (WebHID, WebUSB): each chosen device gets its guide with the connect button,
    // and Back returns to the selection.
    for (const device of ['Ledger', 'Trezor', 'BitBox02']) {
      await devices.getByRole('button', { name: device, exact: true }).click();
      const guide = page.getByRole('region', { name: `Connect your ${device}` });
      await expect(guide.getByRole('button', { name: 'Connect with USB' })).toBeVisible();
      await page.getByRole('button', { name: 'Back' }).click();
      await expect(devices).toBeVisible();
    }
    await expect(page.getByText('Hardware wallets are not available in this version of the wallet yet.')).toHaveCount(
      0,
    );
    // The wallet is open, so the page does not send the visitor to open it.
    await expect(page.getByText('Open your wallet first to add a hardware wallet.')).toHaveCount(0);
    // wallet-api's local environment has `walletManagement` off: it refuses the list, so the list cannot load.
    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: 'Your hardware wallet accounts could not be loaded. Try again later.' }),
    ).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: 'Back' }).click();
    await expectDesk(page);
    expect(walletRequests.length).toBeGreaterThan(0);
    expect(new Set(walletRequests)).toEqual(new Set(['GET /v1/wallet/wallets']));
  });

  test.fixme('a device account is registered with wallet-api as an xpub wallet and its receive address checked on the device', async () => {
    // Pending on `walletManagement` on in the wallet-api the harness runs (xpub wallets of wallet-api#93 are merged) and
    // on a device emulator in the harness for the signer of @dfx.swiss/wallet/hardware. The case: open the wallet, Settings > Hardware wallets,
    // connect the emulated device, check that wallet-api stores the account key with its origin (and no private
    // key), that the page shows the receive address wallet-api derived, and that the device shows the same one.
  });

  test.fixme('a payment from a device account is prepared by wallet-api, signed on the device and sent', async () => {
    // Pending on the case above (`walletManagement` in the harness and a device emulator); wallet-api#95 (prepared
    // payments with BIP-32 derivations for an xpub wallet) is merged.
    // The case: fund the device account on regtest, send from it, check that wallet-api's outbox holds the
    // transaction the device signed, that the sync service broadcast it, and that it confirms.
  });
});
