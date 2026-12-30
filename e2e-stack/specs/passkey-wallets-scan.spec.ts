/**
 * Add wallet of the passkey wallet with the camera, against the real wallet-api (switch walletManagement,
 * src/config/features/): the camera reads the QR code of an account key, the page recognises it on the device, confirms it and
 * adds it. End to end: the real frontend, wallet-api with its own Postgres and its sync service, and the Bitcoin regtest
 * chain. The device is the Chromium virtual authenticator with PRF (fixtures/passkey-wallet.ts).
 *
 * The case runs on the isolated loc build of the app (compose.yml frontend-locdev) against wallet-api in its `dev` environment, as passkey-wallets.spec.ts
 * does (fixtures/further-wallets.ts): wallet-api's `loc` environment keeps `walletManagement` off.
 * While the app switch is off, newWallet proves the further wallets unreachable and the case ends there.
 *
 * The camera is Chromium's own fake camera (fixtures/qr-camera.ts): the browser of this file starts with a camera that
 * shows the QR code of an account key made here, and the page reads it from the real MediaStream. This case has a file
 * of its own because the launch options of a browser can only be set for a whole file (a browser with other launch
 * options needs a new worker, which Playwright refuses inside a describe), and the cases of passkey-wallets.spec.ts and
 * passkey-wallets-recognition.spec.ts need a browser without a camera: Add wallet opens the camera at once, and a camera
 * that reads a code would take the screen before they reach Choose type, Paste or Enter.
 *
 * Owns no route: the wallets are a sheet of /wallet, whose route auth.spec.ts claims (registry/auth-account.ts).
 *
 * What the test plants: nothing in wallet-api. The recovery words whose account key the camera shows are made here,
 * independently of the app and of `@dfx.swiss/wallet` (fixtures/bip84.ts). The outcome is checked on the screen first,
 * then in wallet-api's tables.
 */

import { ethers } from 'ethers';
import { expect, test } from './fixtures';
import { regtestAccountVpub, regtestReceiveAddress } from './fixtures/bip84';
import {
  accountWallets,
  expectRecognised,
  FURTHER_WALLETS_BROWSER_ARGS,
  FURTHER_WALLETS_ENV as ENV,
  newWallet,
  openWallets,
  submitAdd,
  walletAddresses,
  walletRow,
  walletsStep,
} from './fixtures/further-wallets';
import { glassOn } from './fixtures/passkey-wallet';
import { fakeCameraArgs, writeQrVideo } from './fixtures/qr-camera';
import { setPriceMockMode, setWalletApiReachable, waitFor } from './fixtures/wallet-api';

// Another wallet's recovery words, made here; the camera shows the QR code of its account key. Chromium reads the video
// when it starts, so the file is written at module load, before the browser of this file launches. The browser launches with
// FURTHER_WALLETS_BROWSER_ARGS, as every further-wallets spec; the isolated loc build calls its local API
// http://localhost:3015.
const SCANNED_MNEMONIC = ethers.Wallet.createRandom().mnemonic.phrase;
const SCANNED_VPUB = regtestAccountVpub(SCANNED_MNEMONIC);

test.use({
  launchOptions: {
    args: [...FURTHER_WALLETS_BROWSER_ARGS, ...fakeCameraArgs(writeQrVideo('passkey-wallets-vpub', SCANNED_VPUB))],
  },
});

// Add wallet opens the camera at once, in the glass design through its row «Scan QR code»: the first code it reads is
// recognised on the device and confirmed.
test.describe('Passkey wallet: a further wallet read with the camera', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  test('an account key read with the camera is recognised, confirmed and added', async ({ page }) => {
    test.setTimeout(300_000);
    const { walletAccountId, on } = await newWallet(page, 'E2E wallets scan');
    if (!on) return;
    await openWallets(page);
    await walletsStep(page, 'Wallets').getByRole('button', { name: 'Add wallet' }).click();
    const sheet = walletsStep(page, 'Add wallet');
    if (glassOn()) await sheet.getByRole('button', { name: /^Scan QR code / }).click();

    // The vpub tells its script type (BIP-84): no question to wallet-api, the confirmation comes at once.
    await expectRecognised(sheet, 'Extended public key', 'Watch-only');
    await sheet.getByLabel('Name').fill('Scanned account');
    await submitAdd(page);
    await expect(walletRow(page, 'Scanned account')).toContainText('Watch-only');

    // wallet-api stored the scanned key: its first receive address is the one BIP-84 computes here from the words.
    const [scanned] = await waitFor(
      'the scanned xpub wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(scanned.kind).toBe('xpub');
    expect(await walletAddresses(scanned.id)).toContain(regtestReceiveAddress(SCANNED_MNEMONIC, 0));
  });
});
