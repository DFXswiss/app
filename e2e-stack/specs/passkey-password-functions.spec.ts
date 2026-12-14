/**
 * Every function of the passkey wallet run by a password account against the real wallet-api (CONTRIBUTING.md,
 * "Password wallets are equal to PRF wallets": every function works for a password account as for a PRF account). The
 * device is the Chromium virtual authenticator WITHOUT the PRF extension (fixtures/password-wallet.ts); the account keeps
 * "Keep the wallet unlocked on this device" as the app proposes, unless a case says otherwise. Each case is the
 * password twin of the PRF case named in docs/passkey-wallet-scenarios.md and asserts the same outcome.
 *
 * The cases run on the DEV build of the app (http://localhost:3003) against wallet-api in DEV behind front-api-dev, the
 * one wallet-api of the harness with `passwordWallet` on. They follow the switches of the build
 * (src/config/features/test.json, fixtures/feature-switches.ts): a feature a case covers must be on in it (the message
 * says which), and wallet management, imported seeds, hardware wallets and DFX Ultra are checked in whatever position
 * the build has them, with no request of a feature that is off (fixtures/password-wallet.ts).
 *
 * Covered: PW-PW-008 and PW-PF-003 (receive: unconfirmed, then confirmed, the transaction page, the total, the asset
 * list and the chart from the portfolio, another currency), PW-PW-009 with BTC and sats, the values in CHF and a custom
 * fee rate (prepared by wallet-api, signed on the device, broadcast by the sync service, confirmed), PW-CA-009 (Cancel
 * payment from the home screen: replaced in the mempool, then cancelled for good), PW-EX-004 (the data of "Open your
 * wallet outside DFX" open the same wallet watch-only in Bitcoin Core), PW-LP-006 (the last-passkey warning, its way to
 * the recovery words with the password, and the confirmed block), PW-OF-007 (the offline view of a password wallet, with
 * and without "Keep the wallet unlocked": a copy on the device only while it is kept), PW-TR-006 (the tiles open
 * /wallet/buy and /wallet/sell signed in with the wallet's address, and a sell is paid by the wallet itself), PW-IN-007
 * and PW-XI-006 (a new password wallet through an invitation link signs in to DFX at once as the referrer's invitation).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the address the wallet shows and the
 * blocks the tests mine; for the trade pages KYC level 50, a deposit limit, complete personal data and an IBAN on the
 * account the wallet's own sign-in opened, and an unused regtest deposit address of the DFX API (as passkey-wallet.spec.ts
 * does); for the invitation a referrer and its invitation wallet in the DFX database (fixtures/invitation.ts). Outcomes
 * are checked on the screen first, then in wallet-api's tables, the DFX database and the chain.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test, trackRow, waitForRow } from './fixtures';
import { queryRows } from './fixtures/db';
import { cleanupCreatedData, createBankAccount, ensurePersonalDataComplete } from './fixtures/factories';
import { extendedKeyBody } from './fixtures/bip84';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { createInvitationWallet, expectWalletInvitation, storedInviteKey } from './fixtures/invitation';
import { backToDesk, expectDesk, openReceiveAddress, reloadUntilShown, walletPage } from './fixtures/passkey-wallet';
import {
  expectNoRequestOfExcludedFeatures,
  expectPasswordSettings,
  PASSWORD,
  PASSWORD_ENV,
  recordWalletRequests,
  registerPasswordWallet,
  switchOn,
  WRONG_PASSWORD,
} from './fixtures/password-wallet';
import {
  bitcoinRpc,
  blockCount,
  mempoolTxids,
  mineBlocks,
  payTo,
  receivedSats,
  receiverAddress,
} from './fixtures/regtest';
import { TEST_IBAN } from './fixtures/test-data';
import {
  outgoingTransactions,
  registeredAddresses,
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  waitForSyncJobSuccess,
  walletDb,
} from './fixtures/wallet-api';

// The DEV build calls dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const ENV = PASSWORD_ENV;
/** 15 000 sats at the price mock's 72 514.31 CHF/BTC, rounded as wallet-api rounds. */
const CHF_15000 = '10.88';
/** A history row that has not reached a block yet: the Bitcoin history says Unconfirmed, the merged one Pending. */
const NOT_CONFIRMED = /Unconfirmed|Pending|Processing/;

/** The feature a case covers is on in the build it runs on. */
function requireSwitch(name: string): void {
  expect(switchOn(name), `this case covers ${name}; the build under test must have it on`).toBe(true);
}

/** A password wallet on the DEV build that received `sats` in a mined block, synced; its account and address. */
async function fundedPasswordWallet(
  page: Page,
  name: string,
  sats: number,
  keepUnlocked = true,
): Promise<{ accountId: string; address: string; origin: string }> {
  const { accountId, origin } = await registerPasswordWallet(page, name, { keepUnlocked });
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  await payTo(address, sats);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  await waitForAccountSynced(accountId, 90_000, ENV);
  return { accountId, address, origin };
}

/**
 * Check the payment, with wallet-api's prepare. Until the sync service has read the addresses Send asked about, prepare
 * answers 409 AccountSyncPending ("still being synchronised") with Try again; the visitor waits and tries again, and so
 * does the test, a bounded number of times (as passkey-cancel.spec.ts does). Returns the review and its confirm button.
 */
async function preparedReview(page: Page, accountId: string): Promise<{ review: Locator; confirm: Locator }> {
  const review = page.getByTestId('passkey-send-review');
  await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
  const confirm = review.getByRole('button', { name: 'Confirm and send' });
  const prepareError = page.getByTestId('passkey-send-review-error');
  for (let attempt = 0; ; attempt += 1) {
    await expect(confirm.or(prepareError)).toBeVisible({ timeout: 30_000 });
    if (await confirm.isVisible()) break;
    await expect(prepareError).toContainText('still being synchronised');
    expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
    await waitForAccountSynced(accountId, 90_000, ENV);
    await page.getByRole('button', { name: 'Try again' }).click();
  }
  return { review, confirm };
}

/** Opens Send, enters the destination by hand and returns the amount step. */
async function openSendAmount(page: Page, destination: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await walletPage(page, 'Send').getByRole('button', { name: 'Enter', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Enter address' });
  await dialog.getByRole('textbox', { name: 'Bitcoin address' }).fill(destination);
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  const amount = page.getByTestId('passkey-send-amount');
  await expect(amount).toBeVisible();
  return amount;
}

/** Sends 15 000 sats to a receiver outside the wallet and waits until it is broadcast; returns its txid. */
async function sendUnconfirmed(page: Page, accountId: string): Promise<string> {
  const amount = await openSendAmount(page, await receiverAddress());
  if (switchOn('walletBtcAmount')) await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
  await amount.getByLabel('Amount (sats)').fill('15000');
  await amount.getByRole('button', { name: 'Continue', exact: true }).click();
  const { confirm } = await preparedReview(page, accountId);
  await confirm.click();
  const done = page.getByTestId('passkey-send-done');
  await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
  const [sent] = await waitFor(
    'the payment to be broadcast',
    () => outgoingTransactions(accountId, ENV),
    (rows) => rows[0]?.status === 'broadcast',
  );
  await done.getByRole('button', { name: 'Done' }).click();
  await expectDesk(page);
  return sent.txid;
}

/** The history region of the desk. */
function history(page: Page): Locator {
  return page.getByRole('region', { name: 'History' });
}

test.describe('Every wallet function with a password account', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  test.afterEach(async ({ context }, testInfo) => {
    await context.setOffline(false);
    if (testInfo.status === testInfo.expectedStatus) return;
    for (const [index, open] of context.pages().entries()) {
      const text = await open
        .locator('body')
        .innerText()
        .catch(() => '(closed)');
      console.log(`--- page ${index} ${open.url()}\n${text.slice(0, 1500)}`);
    }
  });

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('receive: a payment shows unconfirmed, then confirmed, with its page, the total, the portfolio and another currency', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    const requests = recordWalletRequests(page);
    const { accountId } = await registerPasswordWallet(page, 'E2E password receive');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    // wallet-api registered the address the desk shows for this account.
    expect((await registeredAddresses(accountId, ENV)).bitcoin).toBe(address);

    await payTo(address, 100_000);
    const received = history(page)
      .getByRole('button')
      .filter({ hasText: /Received/ })
      .filter({ hasText: '+0.001' });
    await reloadUntilShown(page, received.filter({ hasText: NOT_CONFIRMED }), 180_000);
    // 100 000 sats at 72 514.31 CHF/BTC, marked as the test value of a regtest coin.
    await expect(
      page.getByRole('button', { name: /^Total balance 72 \.51 CHF Test value at the Bitcoin price$/ }),
    ).toBeVisible();

    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);
    await reloadUntilShown(page, received.filter({ hasNotText: NOT_CONFIRMED }), 180_000);

    // The portfolio (switch walletPortfolio): the asset with its value, and the chart that ends at the total.
    requireSwitch('walletPortfolio');
    await waitForSyncJobSuccess('portfolio', undefined, ENV);
    const assets = page.getByRole('region', { name: 'Your assets' });
    const row = assets.getByTestId('passkey-asset-row').filter({ hasText: '0.001 BTC' });
    await reloadUntilShown(page, row.filter({ hasText: /CHF\s?72\.51/ }), 180_000);
    await expect(page.getByRole('img', { name: /^Total balance over 1W: from .+ to CHF 72\.51\.$/ })).toBeVisible({
      timeout: 30_000,
    });

    // Another currency: wallet-api values the same balance in EUR (77 810.20 EUR/BTC).
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'EUR', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /^Total balance 77 \.81 €/ })).toBeVisible({ timeout: 30_000 });

    // The page of the payment, opened from the history, says it is confirmed.
    await received.first().click();
    await expect(page).toHaveURL(/\/wallet\/tx\//);
    await expect(page.getByRole('heading', { level: 1, name: /^Received/ })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^(Confirmed|Completed)/).first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);

    await expectPasswordSettings(page);
    expectNoRequestOfExcludedFeatures(requests);
  });

  test('send: typed in BTC and sats, valued in CHF, at a custom fee rate; prepared by wallet-api, signed on the device, broadcast and confirmed', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    requireSwitch('walletBtcAmount');
    requireSwitch('walletFiatValues');
    requireSwitch('walletCustomFee');
    const requests = recordWalletRequests(page);
    const { accountId } = await fundedPasswordWallet(page, 'E2E password send', 200_000);
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 145 \.03 CHF/ }), 180_000);
    await waitForSyncJobSuccess('price-quotes', 120_000, ENV);

    // The amount in BTC, the unit button to sats and back, and its value from wallet-api.
    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination);
    await expect(amount.getByText('Available 0.002 BTC', { exact: true })).toBeVisible();
    await amount.getByLabel('Amount (BTC)').fill('0.00015');
    const amountFiat = amount.getByTestId('passkey-amount-fiat');
    await expect(amountFiat).toContainText(`CHF ${CHF_15000}`, { timeout: 30_000 });
    await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
    await expect(amount.getByLabel('Amount (sats)')).toHaveValue('15000');
    await amount.getByRole('button', { name: 'sats, switch to BTC' }).click();
    await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('0.00015');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();

    const { review, confirm } = await preparedReview(page, accountId);
    await expect(review.getByText('0.00015 BTC', { exact: true })).toBeVisible();
    await expect(review.getByTestId('passkey-review-fiat')).toContainText(`CHF ${CHF_15000}`);

    // A custom rate inside wallet-api's bounds, none of the three choices: Apply prepares the payment at that rate.
    const options = review.getByRole('group', { name: 'Network fee' }).getByRole('button');
    const rates = (await options.allTextContents()).slice(0, 3).map((text) => Number(/(\d+) sat\/vB/.exec(text)?.[1]));
    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    const bounds = review.getByText(/^\d+ to \d+ sat\/vB$/);
    await expect(bounds).toBeVisible({ timeout: 10_000 });
    const [min, max] = ((await bounds.textContent()) ?? '').match(/\d+/g)!.map(Number);
    const rate = Array.from({ length: max - min + 1 }, (_, index) => min + index).find(
      (candidate) => candidate > 1 && !rates.includes(candidate),
    )!;
    await review.getByLabel('Fee rate (sat/vB)').fill(String(rate));
    await review.getByRole('button', { name: 'Apply' }).click();
    await expect(review.getByRole('button', { name: /Custom/ })).toContainText(`${rate} sat/vB`, { timeout: 30_000 });
    await expect(confirm).toBeEnabled();
    const feeRow = review.locator('dl > div').filter({ has: page.locator('dt', { hasText: 'Network fee' }) });
    const fee = Number(/(\d+) sats/.exec((await feeRow.locator('dd').textContent()) ?? '')?.[1]);
    expect(Number.isInteger(fee) && fee > 0, `network fee ${fee}`).toBe(true);
    await confirm.click();

    // Payment sent: the amount, its value; the key on the device signed what wallet-api prepared.
    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
    await expect(done.getByText('0.00015 BTC', { exact: true })).toBeVisible();
    await expect(done.getByTestId('passkey-send-done-fiat')).toContainText(`CHF ${CHF_15000}`);
    const [sent] = await waitFor(
      'the payment to be broadcast',
      () => outgoingTransactions(accountId, ENV),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toMatchObject({ amount: '15000', destination, fee: String(fee) });
    expect(await mempoolTxids()).toContain(sent.txid);
    const entry = await bitcoinRpc<{ vsize: number; fees: { base: number } }>('getmempoolentry', [sent.txid]);
    expect(Math.round(entry.fees.base * 100_000_000)).toBe(fee);
    expect(fee / entry.vsize).toBeGreaterThanOrEqual(rate);

    // The desk lists it as outgoing; a block confirms it, and the receiver has exactly the sats.
    await done.getByRole('button', { name: 'Done' }).click();
    await expectDesk(page);
    await reloadUntilShown(
      page,
      page.getByTestId('passkey-outgoing').getByRole('button').filter({ hasText: 'Sent, waiting for confirmation' }),
    );
    await mineBlocks(1);
    await waitFor(
      'the payment to be confirmed',
      () => outgoingTransactions(accountId, ENV),
      (rows) => rows[0]?.status === 'confirmed',
    );
    expect(await receivedSats(destination, 1)).toBe(15_000);
    await reloadUntilShown(
      page,
      history(page).getByRole('button').filter({ hasText: /^Sent/ }).filter({ hasNotText: NOT_CONFIRMED }),
      180_000,
    );
    expectNoRequestOfExcludedFeatures(requests);
  });

  test('cancel a payment: replaced in the mempool, then cancelled for good', async ({ page }) => {
    test.setTimeout(480_000);
    requireSwitch('walletBitcoinCancel');
    const { accountId } = await fundedPasswordWallet(page, 'E2E password cancel', 200_000);
    const txid = await sendUnconfirmed(page, accountId);

    const outgoing = page.getByTestId('passkey-outgoing');
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
    await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
      timeout: 60_000,
    });

    // The device signed the replacement wallet-api prepared; the node took it and evicted the payment.
    type Outbox = { txid: string; status: string; replaces_txid: string | null };
    const outbox = () =>
      walletDb<Outbox>(
        `SELECT txid, status, replaces_txid FROM btc_outgoing_transaction WHERE wallet_account_id = $1 ORDER BY created_at`,
        [accountId],
        ENV,
      );
    const [, replacement] = await waitFor(
      'the replacement to be broadcast',
      outbox,
      (rows) => rows[1]?.replaces_txid === txid && rows[1]?.status === 'broadcast',
    );
    const mempool = await mempoolTxids();
    expect(mempool).toContain(replacement.txid);
    expect(mempool).not.toContain(txid);

    await mineBlocks(1);
    await waitFor(
      'the payment to be replaced',
      outbox,
      (rows) => rows[0]?.status === 'replaced' && rows[1]?.status === 'confirmed',
    );
    // The home screen lists it as cancelled, and its page says so.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    await expect(async () => {
      await page.reload();
      await expectDesk(page);
      const row = outgoing.getByRole('listitem').first().getByRole('button').first();
      await row.click({ timeout: 10_000 });
      await expect(page.getByTestId('passkey-cancellation')).toContainText('This payment was cancelled.', {
        timeout: 10_000,
      });
    }).toPass({ timeout: 120_000 });
  });

  test('the data of "Open your wallet outside DFX" open the same wallet watch-only in Bitcoin Core', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    requireSwitch('walletExit');
    const { accountId } = await registerPasswordWallet(page, 'E2E password exit');
    const receiveAddress = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Open your wallet outside DFX/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Open your wallet outside DFX' });
    const shown = async (testId: string) => ((await sheet.getByTestId(testId).innerText()) ?? '').replace(/\s+/g, '');
    const firstAddress = await shown('passkey-exit-address');
    const multipath = await shown('passkey-exit-multipath');
    const accountKey = await shown('passkey-exit-xpub');
    const segwitKey = await shown('passkey-exit-zpub');
    expect(firstAddress).toBe(receiveAddress);
    expect((await registeredAddresses(accountId, ENV)).bitcoin).toBe(firstAddress);
    expect(extendedKeyBody(segwitKey)).toBe(extendedKeyBody(accountKey));
    expect(multipath).toMatch(new RegExp(`^wpkh\\(\\[[0-9a-f]{8}/84h/1h/0h\\]${accountKey}/<0;1>/\\*\\)#[a-z0-9]{8}$`));

    const [receiveChain] = await bitcoinRpc<string[][]>('deriveaddresses', [multipath, [0, 0]]);
    expect(receiveChain[0]).toBe(firstAddress);
    const watchName = `e2e-watch-password-${Date.now()}`;
    await bitcoinRpc('createwallet', [watchName, true, true, '', false, true]);
    try {
      const imported = await bitcoinRpc<{ success: boolean }[]>(
        'importdescriptors',
        [[{ desc: multipath, timestamp: 'now', active: false, range: [0, 20] }]],
        watchName,
      );
      expect(imported.every((result) => result.success)).toBe(true);
      await payTo(firstAddress, 25_000);
      await mineBlocks(1);
      await expect
        .poll(
          async () => (await bitcoinRpc<{ mine: { trusted: number } }>('getbalances', [], watchName)).mine.trusted,
          { timeout: 60_000 },
        )
        .toBe(0.00025);
    } finally {
      await bitcoinRpc('unloadwallet', [watchName]);
    }
  });

  test('the last-passkey warning names no PRF, its way to the recovery words asks for the password, and the confirmed block revokes the passkey', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    requireSwitch('lastPasskeyWarning');
    const { device, accountId } = await registerPasswordWallet(page, 'E2E password last passkey');
    const credentialId = await device.onlyCredentialId();

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    const warning = page.getByTestId('passkey-revoke-last');
    await expect(warning).toContainText('This is your only passkey.', { timeout: 30_000 });
    const dialog = page.getByRole('dialog', { name: 'Block passkey' });
    await expect(dialog).not.toContainText(/PRF/);

    // The words open with the password of this account.
    await warning.getByRole('button', { name: 'Show recovery words now' }).click();
    const warnings = page.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
    await expect(warnings).toHaveCount(6, { timeout: 30_000 });
    for (const box of await warnings.all()) await box.check();
    await page.locator('#passkey-words-password').fill('not the password 0');
    await page.getByRole('button', { name: 'Show recovery phrase' }).click();
    await expect(page.getByText(WRONG_PASSWORD)).toBeVisible({ timeout: 60_000 });
    await page.locator('#passkey-words-password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Show recovery phrase' }).click();
    await expect(page.getByTestId('passkey-recovery-words').getByRole('listitem')).toHaveCount(12, { timeout: 60_000 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);

    // The confirmed block revokes the last passkey.
    await page.getByRole('button', { name: 'Settings' }).click();
    const finish = page.waitForRequest('**/v1/wallet/revoke/finish');
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await expect(warning).toContainText('This is your only passkey.', { timeout: 30_000 });
    await page.getByLabel('I understand that this cannot be undone.').check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    expect(((await finish).postDataJSON() as { confirmLast?: unknown }).confirmLast).toBe(true);
    await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    const [row] = await walletDb<{ revoked_at: Date | null }>(
      `SELECT revoked_at FROM passkey_credential WHERE credential_id = $1`,
      [credentialId],
      ENV,
    );
    expect(row.revoked_at).not.toBeNull();
    expect(accountId).toBeTruthy();
  });

  for (const keepUnlocked of [true, false]) {
    test(`offline the last state shows read-only and back online the desk loads again; a copy on the device only ${
      keepUnlocked ? 'while the wallet is kept unlocked' : 'never without Keep the wallet unlocked'
    }`, async ({ page, context }) => {
      test.setTimeout(240_000);
      requireSwitch('walletOfflineView');
      await registerPasswordWallet(page, `E2E password offline ${keepUnlocked ? 'kept' : 'not kept'}`, {
        keepUnlocked,
      });
      await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible();
      const copies = () =>
        page.evaluate(
          () =>
            new Promise<number>((resolve, reject) => {
              const open = indexedDB.open('dfx-wallet');
              open.onerror = () => reject(open.error);
              open.onsuccess = () => {
                const db = open.result;
                const names = Array.from(db.objectStoreNames);
                if (names.length === 0) return resolve(0);
                let count = 0;
                let pending = names.length;
                for (const name of names) {
                  const all = db.transaction(name, 'readonly').objectStore(name).getAll();
                  all.onerror = () => reject(all.error);
                  all.onsuccess = () => {
                    for (const item of all.result as unknown[]) {
                      const value = ((item as { value?: unknown })?.value ?? item) as
                        Record<string, unknown> | undefined;
                      if (typeof value?.syncedAt === 'number' && typeof value?.accountId === 'string') count += 1;
                    }
                    pending -= 1;
                    if (pending === 0) resolve(count);
                  };
                }
              };
            }),
        );
      if (keepUnlocked) await expect.poll(copies, { timeout: 30_000 }).toBe(1);
      else expect(await copies()).toBe(0);

      let sent = 0;
      page.on('request', (request) => {
        if (new URL(request.url()).pathname.includes('/v1/wallet/')) sent += 1;
      });
      await context.setOffline(true);
      const notice = page.getByTestId('passkey-offline');
      await expect(notice).toBeVisible({ timeout: 30_000 });
      await expect(notice.getByText(/^Last synchronized on .+/)).toBeVisible();
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      expect(new URL(page.url()).pathname).toBe('/wallet');
      expect(sent).toBe(0);

      await context.setOffline(false);
      await expect(notice).toHaveCount(0, { timeout: 30_000 });
      await expectDesk(page);
      if (!keepUnlocked) expect(await copies()).toBe(0);
    });
  }

  test('the tiles open /wallet/buy and /wallet/sell signed in with the wallet address, and a sell is paid by the wallet itself', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    requireSwitch('walletTradePages');
    const signIns: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth')
        signIns.push((request.postDataJSON() as { address: string }).address);
    });
    const { accountId, address } = await fundedPasswordWallet(page, 'E2E password trade', 300_000);

    // Buy: the tile signs the wallet in to DFX with its own address and pushes the wallet's own page.
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await walletPage(page, 'Receive').getByRole('button', { name: 'Bank purchase' }).click();
    await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 60_000 });
    const buy = walletPage(page, 'Buy');
    await expect(buy.getByRole('heading', { name: 'You spend' })).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBeGreaterThan(0);
    expect(signIns[0]).toBe(address);
    await buy.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/);
    await backToDesk(page, 'Receive');

    // The account gets what a sell needs (KYC, personal data, a limit, an IBAN) and a deposit address of the API.
    const user = await waitForRow<{ id: number; userDataId: number }>(
      `SELECT id, "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [address],
      30_000,
    );
    trackRow('user_data', user.userDataId);
    await queryRows(`UPDATE user_data SET "kycLevel" = 50, "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
    await ensurePersonalDataComplete(user.userDataId, {});
    const jwt = await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
    expect(jwt).toBeTruthy();
    await createBankAccount(jwt as string, { iban: TEST_IBAN, label: 'Password wallet trade BA' });
    await queryRows(
      `DELETE FROM deposit d WHERE d.blockchains = 'BitcoinRegtest'
       AND NOT EXISTS (SELECT 1 FROM deposit_route r WHERE r."depositId" = d.id)`,
    );
    const deposit = await receiverAddress();
    const [depositRow] = await queryRows<{ id: number }>(
      `INSERT INTO deposit (address, blockchains, created, updated) VALUES ($1, 'BitcoinRegtest', NOW(), NOW()) RETURNING id`,
      [deposit],
    );
    trackRow('deposit', depositRow.id);

    // Sell: the reload of the DFX session (new IBAN) keeps the wallet open; the wallet pays the quoted deposit address.
    const quotes: { depositAddress?: string }[] = [];
    page.on('response', async (response) => {
      if (new URL(response.url()).pathname !== '/v1/sell/paymentInfos' || !response.ok()) return;
      quotes.push((await response.json().catch(() => ({}))) as { depositAddress?: string });
    });
    await page.reload();
    await expectDesk(page);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await walletPage(page, 'Send').getByRole('button', { name: 'To bank', exact: true }).click({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    const sell = walletPage(page, 'Sell');
    await expect(sell.getByTestId('wallet-sell-info')).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => quotes.some((quote) => quote.depositAddress === deposit), { timeout: 30_000 }).toBe(true);
    await sell.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
    await expect(page.getByText(/Nice! You are all set!/)).toBeVisible({ timeout: 90_000 });
    const [sent] = await waitFor(
      'the sell payment to be broadcast',
      () => outgoingTransactions(accountId, ENV),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent.destination).toBe(deposit);
    expect(await mempoolTxids()).toContain(sent.txid);
    await mineBlocks(1);
    await expect.poll(() => receivedSats(deposit, 1), { timeout: 60_000 }).toBeGreaterThan(0);
  });

  test('a new password wallet through an invitation link signs in to DFX at once as an invitation of the referrer', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    requireSwitch('walletInvitation');
    const { referrer, walletName } = await createInvitationWallet('password-invite-referrer');
    const signIn = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/v1/auth',
      { timeout: 90_000 },
    );
    await registerPasswordWallet(page, 'E2E password invitation', {
      path: `/wallet?invite=${encodeURIComponent(walletName)}`,
    });
    const response = await signIn;
    expect(response.ok(), `POST /v1/auth returned ${response.status()}`).toBe(true);
    const body = response.request().postDataJSON() as { address: string; wallet?: unknown; inviteKey?: unknown };
    expect(body.wallet).toBe(walletName);
    if (switchOn('walletPendingInvite')) {
      expect(body.inviteKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
      await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
    }
    const user = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [body.address],
      20_000,
    );
    trackRow('user_data', user.userDataId);
    await expectWalletInvitation(user.userDataId, referrer.userDataId);
  });
});
