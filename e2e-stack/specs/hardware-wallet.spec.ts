/**
 * Hardware wallets (Ledger, Trezor, BitBox02) beside the passkey wallet, against the real wallet-api of the harness
 * (compose.yml): the real frontend with the switch hardwareWallets on (loc.json), wallet-api with its own Postgres,
 * and a real passkey wallet opened through a Chromium virtual authenticator (fixtures/passkey-wallet.ts).
 *
 * Owns no route: /wallet/hardware is claimed by auth.spec.ts (registry/auth-account.ts), which checks the page before
 * a wallet is open. This file covers the page of an open wallet.
 *
 * Covered: the visitor opens the hardware wallets from the settings of an open wallet; while the installed wallet-api
 * client (@dfx.swiss/react) has no wallet management, the page says so, offers no device connection and asks
 * wallet-api nothing about wallets; Back returns to the wallet.
 *
 * Pending (test.fixme below), each on what is not merged or released yet - see docs/hardware-wallets.md:
 * - registering a device account needs xpub wallets in wallet-api (wallet-api#93) at the commit of wallet-api.ref,
 *   the wallet management client of @dfx.swiss/react (getWallets, createXpubWallet) and the signers of
 *   @dfx.swiss/wallet/hardware in the version the app pins, and a device emulator in the harness for the signer;
 * - paying from a device account needs prepared payments with BIP-32 derivations (wallet-api#95) as well.
 * Nothing is planted and no request is answered by the test.
 */

import { expect, test } from './fixtures';
import { expectDesk, installPrfAuthenticator, openWallet, registerWallet } from './fixtures/passkey-wallet';
import { setWalletApiReachable } from './fixtures/wallet-api';

test.describe('Hardware wallets with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
  });

  test('an open wallet opens the hardware wallets from its settings and asks wallet-api nothing about wallets', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E hardware wallet');

    // Every request the page makes from here on: the hardware page must not ask wallet-api for wallets while the
    // installed client has no wallet management.
    const walletRequests: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith('/v1/wallet/wallets')) walletRequests.push(`${request.method()} ${pathname}`);
    });

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /^Hardware wallets/ }).click();
    await expect(page).toHaveURL(/\/wallet\/hardware(\?|$)/);
    await expect(page.getByRole('heading', { level: 1, name: 'Hardware wallets' })).toBeVisible({ timeout: 30_000 });

    const devices = page.getByRole('list', { name: 'Devices' });
    for (const device of ['Ledger', 'Trezor', 'BitBox02']) {
      await expect(devices.getByRole('heading', { name: device, exact: true })).toBeVisible();
    }
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Hardware wallets are not available in this version of the wallet yet.' }),
    ).toBeVisible();
    // The wallet is open, so the page does not send the visitor to open it.
    await expect(page.getByText('Open your wallet first to add a hardware wallet.')).toHaveCount(0);
    await expect(devices.getByRole('button')).toHaveCount(0);

    await page.getByRole('button', { name: 'Back' }).click();
    await expectDesk(page);
    expect(walletRequests).toEqual([]);
  });

  test.fixme(
    'a device account is registered with wallet-api as an xpub wallet and its receive address checked on the device',
    async () => {
      // Pending on wallet-api#93 (xpub wallets) at the commit of wallet-api.ref, on a release of @dfx.swiss/react
      // with getWallets and createXpubWallet and of @dfx.swiss/wallet with the hardware signers in the versions the
      // app pins, and on a device emulator in the harness. The case: open the wallet, Settings > Hardware wallets,
      // connect the emulated device, check that wallet-api stores the account key with its origin (and no private
      // key), that the page shows the receive address wallet-api derived, and that the device shows the same one.
    },
  );

  test.fixme('a payment from a device account is prepared by wallet-api, signed on the device and sent', async () => {
    // Pending on wallet-api#95 (prepared payments with BIP-32 derivations for an xpub wallet) in addition to the case
    // above. The case: fund the device account on regtest, send from it, check that wallet-api's outbox holds the
    // transaction the device signed, that the sync service broadcast it, and that it confirms.
  });
});
