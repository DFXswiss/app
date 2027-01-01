/**
 * A BitBox02 as a device account of /wallet/hardware against the real wallet-api of the harness (configuration A of
 * docs/hardware-wallets.md): the key proof, the overview, the receive address with its check on the device, and the
 * removal. The payments of a device account are in hardware-account-send.spec.ts, the other devices in
 * hardware-wallet.spec.ts.
 *
 * The device is a firmware simulator of the maker behind the page's `navigator.hid` (fixtures/bitbox02-hid.ts); the page,
 * the maker's library, wallet-api with its sync service and the node are real. Every address is compared with the one
 * Bitcoin Core derives from the account's descriptor, and with what the device printed. Every flow runs with a passkey
 * wallet and with a password wallet; the titles carry the scenarios of docs/passkey-wallet-scenarios.md. Where the
 * wallet-api of the run carries no `receive` or no `device`, a case proves PW-OFF-014 and ends (fixtures/device-account.ts).
 *
 * Planted: the payments of the regtest node, and in the case of the address cap 1,000 requested addresses in the
 * database of wallet-api, which a visitor cannot reach within a test. Owns no route.
 */
import type { Browser } from '@playwright/test';
import { expect, test } from './fixtures';
import { randomMnemonic, regtestAccountTpub, withDescriptorChecksum } from './fixtures/bip84';
import { installBitBox02Hid } from './fixtures/bitbox02-hid';
import { BitBox02Page } from './fixtures/bitbox02-page';
import { simulator, type SimulatorName } from './fixtures/bitbox02-simulators';
import {
  ADDRESS_MOVED,
  connectWithUsb,
  DeviceDesk,
  FOREIGN_DEVICE,
  mine,
  NodeAccount,
  OFFLINE,
  ONLY_DEVICE_PROVES,
  pause,
  payMany,
  prompts,
  PROOF_LIFETIME_MS,
  replacePayment,
  SCANNING,
  SESSIONS,
  type RegisteredWallet,
} from './fixtures/device-account';
import { accountWallets, openWallets, submitAdd } from './fixtures/further-wallets';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { followAppSwitch, walletApiFeatureOn } from './fixtures/passkey-send-flow';
import { expectDesk } from './fixtures/passkey-wallet';
import { bitcoinRpc, FUNDING_WALLET, payTo } from './fixtures/regtest';
import { REGTEST, setWalletApiReachable, walletDb } from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const PROOF_NOT_VALID = 'This confirmation could not be checked or is no longer valid. Please confirm again.';
const NOT_CHECKABLE = 'This address cannot be checked on a device here.';
const ADDRESS_CAP =
  'This wallet account already watches as many addresses as it can. No receive address is shown for this wallet.';

/** The account of a simulator on the node, before any wallet of the harness knows it: its key read on a page alone. */
async function watchDevice(browser: Browser, name: SimulatorName): Promise<NodeAccount> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const relay = await installBitBox02Hid(page);
    relay.plugIn(simulator(name));
    const device = await BitBox02Page.open(page);
    await device.connect();
    const fingerprint = await device.call<string>('rootFingerprint');
    const key = await device.call<string>('btcXpub', 'rbtc', `m/84'/1'/0'`, 'tpub', false);
    relay.close();
    return await NodeAccount.watch(withDescriptorChecksum(`wpkh([${fingerprint}/84h/1h/0h]${key}/<0;1>/*)`));
  } finally {
    await context.close();
  }
}

/** Pays the account at 25 addresses in a row and at one out of order, ten further on. */
async function payManyAddresses(node: NodeAccount): Promise<void> {
  const first = await node.nextIndex();
  const indexes = [...Array.from({ length: 25 }, (_, offset) => first + offset), first + 35];
  await payMany(
    indexes.map((index) => node.address(0, index)),
    10_000,
  );
  await mine();
  expect(await node.nextIndex()).toBe(first + 36);
}

test.describe('A BitBox02 as a device account', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, 'locdev');
  });

  for (const session of SESSIONS) {
    test(`PW-HW-001, 002, 003, 009: a proof left open keeps the account watch-only, a proof binds it, its first address shows on the device, and it is removed (${session})`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      // Nothing pays this device in the harness, so its account is new for every case.
      const added = await desk.addAccount('c', { hold: true });
      if (!added) return;
      const { wallet, node, display } = added;

      // The device holds the proof; leaving the account gives it up, and the device never shows it.
      await expect(page.getByText('Follow the steps on your BitBox02.')).toBeVisible();
      await display.shown();
      await desk.back();
      await expect.poll(() => desk.relay.connected).toBe(false);
      desk.relay.release();
      expect(await display.shown()).toEqual([]);
      await desk.openAccount(wallet);
      await desk.expectWatchOnly();
      await desk.back();

      // Connected again, the page asks for the proof again. Its request ends unanswered in time: wallet-api refuses the
      // signature, and the account offers the confirmation while its BitBox02 is connected.
      await desk.holdProof();
      expect((await desk.register('BitBox02')).id).toBe(wallet.id);
      await desk.relay.requestHeld();
      await pause(PROOF_LIFETIME_MS + 5_000);
      desk.relay.release();
      await expect(page.getByRole('alert')).toHaveText(PROOF_NOT_VALID, { timeout: 30_000 });
      await desk.expectWatchOnly();
      await display.shown();
      await page.getByRole('button', { name: 'Confirm with your BitBox02' }).click();
      await desk.expectBound();
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(prompts(await display.shown()).join('\n')).toMatch(/DFX Web Wallet key proof [a-z0-9]{8} [0-9a-f]{32}/);

      // What the maker's library keeps on this device, as CONTRIBUTING.md names it.
      const pairing = await page.evaluate(() => window.localStorage.getItem('bitbox02Config'));
      const entry = JSON.parse(pairing ?? '{}') as Record<string, unknown>;
      expect(Object.keys(entry).sort()).toEqual(['app_static_privkey', 'device_static_pubkeys']);
      expect(entry.app_static_privkey).toHaveLength(32);
      for (const key of entry.device_static_pubkeys as number[][]) expect(key).toHaveLength(32);

      expect(await node.nextIndex()).toBe(0);
      await desk.openReceive();
      await desk.expectScannedAddress(node.address(0, 0));
      await desk.checkOnDevice(node.address(0, 0), display);
      await desk.back();

      await desk.remove();
      await expect(page.getByRole('group', { name: 'Devices' })).toBeVisible({ timeout: 30_000 });
      await expect(desk.row(wallet)).toHaveCount(0);
      expect(await accountWallets(desk.accountId)).toEqual([]);
    });

    test(`PW-HW-004, 005, 023, 025, 028: an account used before is scanned, and its receive address follows the payments of the node (${session})`, async ({
      page,
      browser,
    }) => {
      test.setTimeout(900_000);
      const node = await watchDevice(browser, 'b');
      await payManyAddresses(node);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      const added = await desk.addAccount('b', { node });
      if (!added) return;
      const { wallet, display } = added;

      // wallet-api adds one window of addresses with each read, and no timer of the view reads: until the scan has ended
      // the view says so, without an error, and opening it again goes on with it.
      await desk.openReceive();
      await expect(page.getByTestId('hardware-receive-missing')).toHaveText(SCANNING);
      await expect(page.getByTestId('passkey-receive-address')).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await desk.expectScannedHere(node);
      await desk.back();
      await desk.expectBalance(node);
      await expect(await desk.historyRows()).toHaveCount(await node.transactions());

      // Paid while Receive is open and the device holds the check of the shown address: the next one replaces it, and the
      // answer for the earlier one is dropped.
      await desk.openReceive();
      const first = await node.nextAddress();
      await desk.expectAddress(first);
      desk.relay.hold();
      await page.getByRole('button', { name: 'Check on BitBox02' }).click();
      await desk.relay.requestHeld();
      await payTo(first, 20_000);
      const second = await node.nextAddress();
      expect(second).not.toBe(first);
      await desk.expectAddress(second);
      await expect(page.getByTestId('hardware-receive-moved')).toHaveText(ADDRESS_MOVED);
      desk.relay.release();
      await expect(page.getByRole('button', { name: 'Check on BitBox02' })).toBeEnabled({ timeout: 30_000 });
      await expect(page.getByText('The device shows the same address.')).toHaveCount(0);
      await expect(page.getByText(ONLY_DEVICE_PROVES)).toBeVisible();
      await desk.checkOnDevice(second, display);

      // The node replaces the unconfirmed payment to the shown address: the earlier address is free again.
      await mine();
      const payment = await payTo(second, 30_000);
      await desk.expectAddress(await node.nextAddress());
      await expect(page.getByTestId('hardware-receive-moved')).toBeVisible();
      const elsewhere = await bitcoinRpc<string>('getnewaddress', ['', 'bech32'], FUNDING_WALLET);
      await replacePayment(payment, elsewhere, 30_000);
      expect(await node.nextAddress()).toBe(second);
      await desk.expectAddress(second);
      await expect(page.getByTestId('hardware-receive-moved')).toHaveCount(0);

      // Paid while the page is closed.
      await desk.back();
      await desk.back();
      await desk.leave();
      await payTo(second, 40_000);
      await mine();
      await desk.openPage();
      await desk.openAccount(wallet);
      await desk.openReceive();
      await desk.expectAddress(await node.nextAddress());
    });

    test(`PW-HW-021: without the event stream the receive address follows by the poll, and at once when Receive is opened again (${session})`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      let cut = 0;
      await page.route(
        (url) => url.pathname === '/v1/wallet/events',
        async (route) => {
          cut += 1;
          await route.abort();
        },
      );
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      const added = await desk.addAccount('b');
      if (!added) return;
      const { node } = added;
      await desk.openReceive();
      await desk.expectScannedHere(node);
      // Without live updates the page neither streams nor polls, and opening Receive alone brings the next address.
      const app = followAppSwitch('walletLiveUpdates');
      if ((await walletApiFeatureOn('liveUpdates')) && app) {
        expect(cut, 'the page asked for the event stream').toBeGreaterThan(0);
        await payTo(await node.nextAddress(), 20_000);
        await desk.expectAddress(await node.nextAddress(), 90_000);
        await expect(page.getByTestId('hardware-receive-moved')).toHaveText(ADDRESS_MOVED);
      }

      await payTo(await node.nextAddress(), 20_000);
      const next = await node.nextAddress();
      // The visitor opens Receive again until wallet-api's sync service has read the payment, well before the next poll.
      await expect(async () => {
        await desk.reopenReceive();
        await desk.expectAddress(next, 2_000);
      }).toPass({ timeout: 40_000 });
    });

    test(`PW-HW-007, 011, 017: an old firmware registers nothing, another BitBox02 checks nothing, and offline shows nothing (${session})`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      desk.plugIn('old');
      const guide = await desk.choose('BitBox02');
      await guide.getByRole('button', { name: connectWithUsb('BitBox02') }).click();
      await expect(guide.getByRole('alert')).toHaveText('Update the firmware of your BitBox02 in the BitBoxApp.', {
        timeout: 60_000,
      });
      expect(desk.requests.filter((request) => request.startsWith('POST'))).toEqual([]);
      expect(await accountWallets(desk.accountId)).toEqual([]);
      await desk.back();

      const added = await desk.addAccount('b');
      if (!added) return;
      const { node } = added;
      await desk.expectScanned(node);
      const foreign = desk.plugIn('d');
      await desk.openReceive();
      const address = await node.nextAddress();
      await desk.expectAddress(address);
      await page.getByRole('button', { name: 'Check on BitBox02' }).click();
      await expect(page.getByRole('alert')).toHaveText(FOREIGN_DEVICE, { timeout: 60_000 });
      await expect(page.getByText(ONLY_DEVICE_PROVES)).toBeVisible();
      expect(prompts(await foreign.shown()).filter((body) => /bcrt1/.test(body))).toEqual([]);
      await desk.back();
      await expect(page.getByTestId('hardware-balance')).toBeVisible();

      await page.context().setOffline(true);
      await expect(page.getByText(OFFLINE)).toBeVisible();
      for (const gone of ['hardware-balance', 'hardware-receive', 'passkey-receive-address']) {
        await expect(page.getByTestId(gone)).toHaveCount(0);
      }
      await expect(page.getByRole('region', { name: 'History' })).toHaveCount(0);
      await page.context().setOffline(false);
      await desk.expectBalance(node);
    });

    test(`PW-HW-022: account keys pasted into the wallet list have their receive address and no proof and no send (${session})`, async ({
      page,
    }) => {
      test.setTimeout(900_000);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      if (!followAppSwitch('walletManagement')) return;
      await desk.leave();
      const keys: Record<string, { type: RegExp; descriptor: RegExp }> = {
        pkh: { type: /^Legacy/, descriptor: /^pkh\(/ },
        'sh-wpkh': { type: /^Nested SegWit/, descriptor: /^sh\(wpkh\(/ },
        tr: { type: /^Taproot/, descriptor: /^tr\(/ },
        // Native SegWit without the origin of the key: no device account either.
        wpkh: { type: /^Native SegWit/, descriptor: /^wpkh\([^[]/ },
      };
      await openWallets(page);
      for (const [name, { type }] of Object.entries(keys)) {
        await page.getByRole('button', { name: 'Add wallet' }).click();
        await page.getByRole('button', { name: 'Choose type' }).click();
        await page.getByRole('button', { name: /^Extended public key/ }).click();
        const sheet = page.getByRole('dialog', { name: 'Add wallet' });
        await sheet.getByLabel('Name').fill(`Pasted ${name}`);
        await sheet.getByLabel('Extended public key').fill(regtestAccountTpub(randomMnemonic()));
        await sheet.getByRole('button', { name: 'Add wallet' }).click();
        const types = sheet.getByRole('list', { name: 'Address types' });
        await types.getByRole('button', { name: type }).click({ timeout: 60_000 });
        await submitAdd(page);
      }
      const stored = await accountWallets(desk.accountId);
      expect(stored).toHaveLength(Object.keys(keys).length);
      // The sheet has two buttons named Close, its header's first.
      await page
        .getByRole('dialog', { name: 'Wallets' })
        .getByRole('button', { name: 'Close', exact: true })
        .first()
        .click();
      await expectDesk(page);
      await desk.openPage();

      for (const [name, { descriptor }] of Object.entries(keys)) {
        const wallet = stored.find((entry) => descriptor.test(entry.descriptor ?? '')) as RegisteredWallet | undefined;
        if (!wallet) throw new Error(`wallet-api keeps no ${name} wallet`);
        await desk.openAccount(wallet);
        await desk.expectWatchOnly();
        await expect(page.getByRole('button', { name: 'Confirm with your BitBox02' })).toHaveCount(0);
        await desk.openReceive();
        const node = await NodeAccount.watch(wallet.descriptor);
        await desk.expectScannedAddress(node.address(0, 0));
        // `receive` of the wallet list: only with it the page follows a payment and knows what a device can show.
        if (!(await desk.listsReceive())) return;
        await expect(page.getByText(NOT_CHECKABLE)).toBeVisible();
        await expect(page.getByRole('button', { name: /^Check / })).toHaveCount(0);
        await payTo(node.address(0, 0), 20_000);
        await desk.expectAddress(node.address(0, 1));
        await expect(page.getByTestId('hardware-receive-moved')).toBeVisible();
        await desk.back();
        await desk.back();
      }
    });

    test(`PW-HW-024: a watch-only account whose addresses the cap stops shows no address and no balance (${session})`, async ({
      page,
      browser,
    }) => {
      test.setTimeout(600_000);
      const device = await watchDevice(browser, 'b');
      // Used beyond its first window of addresses, so the account needs more than the first ones.
      if ((await device.nextIndex()) <= 20) await payManyAddresses(device);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;

      // Planted: requested addresses of this wallet account up to 45 below the cap of 1,000. A registration asks for 40
      // and fits; the next window does not.
      const [{ asked }] = await walletDb<{ asked: number }>(
        `SELECT count(*)::int AS asked FROM btc_address_request WHERE wallet_account_id = $1 AND blockchain = $2`,
        [desk.accountId, REGTEST],
        'locdev',
      );
      const key = withDescriptorChecksum(`wpkh(${regtestAccountTpub(randomMnemonic())}/0/*)`);
      const planted = await bitcoinRpc<string[]>('deriveaddresses', [key, [0, 1_000 - 45 - asked - 1]]);
      await walletDb(
        `INSERT INTO btc_address_request (blockchain, wallet_account_id, address, first_requested_at, last_requested_at)
         SELECT $2, $1, address, now() - interval '1 day', now() FROM unnest($3::text[]) AS address`,
        [desk.accountId, REGTEST, planted],
        'locdev',
      );

      // The proof is held and given up: the cap concerns a watch-only account only.
      const added = await desk.addAccount('b', { hold: true, node: device });
      if (!added) return;
      await desk.back();
      desk.relay.release();
      await desk.openAccount(added.wallet);
      await desk.expectWatchOnly();
      await expect(page.getByRole('region', { name: 'Balance' })).toContainText(ADDRESS_CAP, { timeout: 180_000 });
      await expect(page.getByTestId('hardware-balance')).toHaveCount(0);
      await desk.openReceive();
      await expect(page.getByTestId('hardware-receive-missing')).toHaveText(ADDRESS_CAP, { timeout: 60_000 });
      await expect(page.getByTestId('passkey-receive-address')).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
    });
  }

  test.fixme('PW-HW-002: the proof is refused on the BitBox02', async () => {
    // Waits for proof 6 of docs/own-key-wallets.md, section 8.2: the published simulator confirms every prompt, and
    // nothing the harness could reach is known that makes it refuse one. The case: the user refuses the message on the
    // device; the page shows «You declined on the BitBox02. Nothing was signed or stored.», and the account is watch-only
    // and offers the confirmation again. src/__tests__/passkey-hardware-page.test.tsx proves the page with a stand-in.
  });
});
