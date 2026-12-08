/**
 * Passkey wallet against the real wallet-api — the functions of the unlocked wallet, end to end:
 * the real frontend, wallet-api with its own Postgres, its sync service, and a Bitcoin regtest chain
 * (bitcoind + electrs). The device is a Chromium virtual authenticator with the PRF extension
 * (fixtures/passkey-wallet.ts), so registration and login are real WebAuthn ceremonies that wallet-api
 * verifies, and the seed is derived on the page from a real PRF output.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts), which checks
 * that each of them opens the unlock form. This file covers what happens after the unlock.
 *
 * Covered: registration and login with the passkey, Receive (unconfirmed and confirmed, valued at the price
 * source's price in CHF and EUR, kept while the price source fails), Send (prepare, review, signature, broadcast,
 * confirmation), more than the balance, the passkey status and a diagnostic from Settings, the recovery phrase
 * checked against the shown address, the self-custody text of the welcome step and the voluntary self-check of
 * the recovery words (M-22), blocking the passkey, wallet-api unreachable at login, and a passkey wallet-api never
 * registered.
 *
 * What the tests plant: nothing in wallet-api. The starting state of a payment test is a payment from the
 * funding wallet of the regtest chain to the address the wallet shows (fixtures/regtest.ts), and blocks the
 * test mines. Outcomes are checked on the screen first, then where they land: wallet-api's tables and the
 * chain.
 *
 * Not covered here (see docs/test-architecture.md, reality declaration "wallet-api in the harness"):
 * - Spark, Lightning, EVM, LNURL and ENS lookups: switched off in wallet-api's loc environment
 *   (403 WalletFamilyDisabled / LookupDisabled), as in every deployed environment; nothing to mock yet.
 * - Bitcoin mainnet and testnet4: the app uses regtest on the loc relying party.
 * - Fee estimates: regtest has none, wallet-api answers its fallback rates.
 */

import { expect, test } from './fixtures';
import {
  backToDesk,
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  openReceiveAddress,
  openSendAmount,
  openWallet,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { regtestReceiveAddress } from './fixtures/bip84';
import { blockCount, mempoolTxids, mineBlocks, payTo, receivedSats, receiverAddress } from './fixtures/regtest';
import {
  outgoingTransactions,
  registeredAddresses,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiGet,
  setPriceMockMode,
  setWalletApiReachable,
  walletDb,
  whilePriceSource,
  whileWalletApiUnreachable,
  waitForSyncJobError,
  waitForSyncJobSuccess,
} from './fixtures/wallet-api';

test.describe('Passkey wallet with wallet-api', () => {
  // A test that timed out inside whileWalletApiUnreachable or whilePriceSource may not have reached its finally;
  // every test starts with wallet-api reachable and the price source answering.
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
  });

  test('wallet-api runs in the stack and offers Bitcoin only', async () => {
    const config = await walletApiGet('/v1/wallet/config');
    expect(config).toEqual({ status: 200, body: { families: { bitcoin: true, spark: false, evm: false } } });
  });

  test('a new wallet is registered with a PRF passkey and keeps its address after a new login', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E register wallet');

    // wallet-api stored the passkey the device holds and the address of the families it offers.
    const credentialId = await device.onlyCredentialId();
    const account = await waitFor(
      'wallet-api to store the passkey',
      () => walletAccountOfCredential(credentialId),
      (row) => row !== undefined,
    );
    expect(account?.revoked_at).toBeNull();
    const registered = await waitFor(
      'the wallet to register its Bitcoin address',
      () => registeredAddresses(account!.wallet_account_id),
      (rows) => typeof rows.bitcoin === 'string',
    );
    expect(registered.bitcoin).toMatch(/^bcrt1q/);

    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    // A reload ends the session (the keys live in the tab only). The same passkey opens the same wallet: the
    // seed comes from the passkey's PRF output, so the address is the same.
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await loginWallet(page);
    expect(await openReceiveAddress(page)).toBe(address);
    expect(await device.passkeys()).toHaveLength(1);
  });

  test('a payment to the receive address shows up, first unconfirmed, then confirmed', async ({ page }) => {
    // Three price-source failures, each waiting for a run of the 2-minute 1D price series job.
    test.setTimeout(900_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E receive wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    const txid = await payTo(address, 100_000);
    const history = page.getByRole('region', { name: 'History' });
    const received = history.getByRole('button').filter({ hasText: 'Received Bitcoin' }).filter({ hasText: '+0.001 BTC' });
    await reloadUntilShown(page, received.filter({ hasText: 'Unconfirmed' }));
    // The total is valued at the price mock's BTC price: 100 000 sats at 72 514.31 CHF/BTC = 72.51 CHF, marked as
    // the test value of a regtest coin.
    await expect(page.getByRole('button', { name: /^Total balance 72 \.51 CHF Test value at the Bitcoin price$/ })).toBeVisible();

    await mineBlocks(1);
    await waitForChainTip(await blockCount());
    await reloadUntilShown(page, received.filter({ hasNotText: 'Unconfirmed' }));
    await expect(page.getByRole('button', { name: /^Total balance 72 \.51 CHF/ })).toBeVisible();

    // The visitor switches the currency; wallet-api values the same balance in EUR: 77 810.20 EUR/BTC.
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'EUR', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /^Total balance 77 \.81 €/ })).toBeVisible({ timeout: 30_000 });

    // The total is the last point of wallet-api's balance history of the chart period, valued with the price
    // series the sync service keeps per period. The visitor shows the chart and picks 1D, whose series the sync
    // service renews every 2 minutes (the default 1W only every 5).
    await page.getByRole('button', { name: 'Show wallet' }).click();
    await page.getByRole('button', { name: '1D', exact: true }).click();
    await expect(page.getByRole('button', { name: '1D', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: /^Total balance 77 \.81 €/ })).toBeVisible({ timeout: 30_000 });

    // The price source fails in each known way (HTTP 500, a malformed answer, CoinGecko's rate limit) for both the
    // current price and the series: wallet-api keeps what it stored, so a reload still values the wallet, and
    // its price route still answers the stored price.
    await waitForSyncJobSuccess('price-history-1d');
    await whilePriceSource('error', async () => {
      let historyError: string | null = null;
      let quoteError: string | null = null;
      for (const mode of ['error', 'malformed', 'rate-limited'] as const) {
        await setPriceMockMode(mode);
        historyError = await waitForSyncJobError('price-history-1d', historyError);
        quoteError = await waitForSyncJobError('price-quotes', quoteError);
        await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 77 \.81 €/ }));
        const prices = await walletApiGet('/v1/wallet/prices');
        expect(prices.status).toBe(200);
        expect((prices.body as { bitcoin: { eur: number } }).bitcoin.eur).toBe(77810.2);
      }
    });

    // The transaction page of the payment, opened from the history.
    await received.click();
    await expect(page).toHaveURL(new RegExp(`/wallet/tx/${txid}`));
    await expect(page.getByRole('heading', { level: 1, name: 'Transaction' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^Confirmed/).first()).toBeVisible({ timeout: 30_000 });
  });

  test('a payment is prepared by wallet-api, signed on the device, sent by the sync service and confirmed', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E send wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 200_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount());
    // 200 000 sats at 72 514.31 CHF/BTC.
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 145 \.03 CHF/ }));
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    // The desk asked about the next receive addresses after the payment; prepare refuses them until synced.
    await waitForAccountSynced(account!.wallet_account_id);

    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination);
    await amount.getByLabel('Amount (sats)').fill('15000');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
    await expect(review.getByText('15000 sats', { exact: true })).toBeVisible();
    await review.getByRole('button', { name: 'Confirm and send' }).click();

    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });

    // wallet-api's outbox holds the transaction, the sync service broadcast it, and the node has it.
    const [sent] = await waitFor(
      'the payment to be broadcast',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toMatchObject({ amount: '15000', destination });
    expect(await mempoolTxids()).toContain(sent.txid);

    await mineBlocks(1);
    await waitFor(
      'the payment to be confirmed',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'confirmed',
    );
    expect(await receivedSats(destination, 1)).toBe(15_000);
  });

  test('more than the balance is refused before anything is signed', async ({ page }) => {
    test.setTimeout(240_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E insufficient wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 50_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount());
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 36 \.26 CHF/ }));
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    const amount = await openSendAmount(page, await receiverAddress());
    await amount.getByLabel('Amount (sats)').fill('900000');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const notice = amount.getByTestId('passkey-send-amount-over');
    await expect(notice).toContainText('That is more than you have.', { timeout: 30_000 });
    await expect(page.getByTestId('passkey-send-review')).toHaveCount(0);

    expect(await outgoingTransactions(account!.wallet_account_id)).toEqual([]);
  });

  test('login while wallet-api is unreachable shows an error and works once it is back', async ({ page }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E outage wallet');
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });

    // The login's first request to wallet-api (authenticate/begin) meets a refused connection at the gateway.
    await whileWalletApiUnreachable(async () => {
      await page.getByRole('button', { name: 'Log in' }).click();
      await expect(page.getByRole('alert')).toHaveText('Something went wrong. Please try again.', { timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    });

    // wallet-api is back: Try again runs the login again, and the same passkey opens the wallet.
    await page.getByRole('button', { name: 'Try again' }).click();
    await expectDesk(page);
  });

  test('settings: the passkey status and a diagnostic come from wallet-api', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E settings wallet');
    const account = await walletAccountOfCredential(await device.onlyCredentialId());

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Check passkey status' }).click();
    await expect(page.getByText('Passkeys on this account: 1.')).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: 'Record a diagnostic' }).click();
    await expect(page.getByText('Diagnostic recorded.')).toBeVisible({ timeout: 30_000 });
    const diagnostics = await walletDb<{ n: number }>(
      `SELECT count(*)::int AS n FROM passkey_diagnostic WHERE wallet_account_id = $1`,
      [account!.wallet_account_id],
    );
    expect(diagnostics[0].n).toBe(1);
  });

  test('the recovery phrase is the seed of the wallet the passkey opens', async ({ page }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E words wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Export recovery phrase' }).click();
    const warnings = page.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
    await expect(warnings).toHaveCount(6);
    for (const box of await warnings.all()) await box.check();
    await page.getByRole('button', { name: 'Show recovery phrase' }).click();

    const words = page.getByTestId('passkey-recovery-words').getByRole('listitem');
    await expect(words).toHaveCount(12, { timeout: 30_000 });
    const mnemonic = (await words.allInnerTexts()).map((text) => text.replace(/^\s*\d+\s*/, '').trim()).join(' ');
    // Computed here from the words alone: the first receive address of BIP-84 account 0 on regtest.
    expect(regtestReceiveAddress(mnemonic, 0)).toBe(address);
  });

  test('the welcome step explains self-custody as plain text with the exit guide link, without an extra step', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have an account?')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Open a new account' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();

    await expect(
      page.getByText('You alone hold your bitcoin. DFX can neither access it nor restore it.'),
    ).toBeVisible();
    await expect(
      page.getByText('You can find your 12 recovery words at any time under Settings → Security.'),
    ).toBeVisible();
    const guide = page.getByRole('link', { name: 'How to open your wallet with your 12 words, without DFX' });
    await expect(guide).toHaveAttribute('href', 'https://docs.dfx.swiss/en/wallet-exit.html');
    await expect(guide).toHaveAttribute('target', '_blank');
    // Informational only: nothing to tick before the wallet is created.
    await expect(page.getByRole('checkbox')).toHaveCount(0);

    await page.getByLabel('Wallet name').fill('E2E welcome wallet');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expectDesk(page);
  });

  test('the voluntary self-check asks words of the shown phrase, sends nothing and can be left at any time', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E self-check wallet');

    // Requests in flight, followed from here on: the desk's own loading (config, accounts, address sync, chart) and
    // the reveal may still be running when the words appear.
    // Keyed by the request object, so two parallel requests to the same URL are two entries.
    const inFlight = new Set<object>();
    let lastActivity = Date.now();
    const started = (request: object): void => {
      inFlight.add(request);
      lastActivity = Date.now();
    };
    const ended = (request: object): void => {
      inFlight.delete(request);
      lastActivity = Date.now();
    };
    page.on('request', started);
    page.on('requestfinished', ended);
    page.on('requestfailed', ended);

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Export recovery phrase' }).click();
    for (const box of await page.getByTestId('passkey-recovery-warnings').getByRole('checkbox').all()) {
      await box.check();
    }
    await page.getByRole('button', { name: 'Show recovery phrase' }).click();
    const items = page.getByTestId('passkey-recovery-words').getByRole('listitem');
    await expect(items).toHaveCount(12, { timeout: 30_000 });
    const words = (await items.allInnerTexts()).map((text) => text.replace(/^\s*\d+\s*/, '').trim());

    // The check runs on the device only: once nothing has been in flight for a second, the page makes no request at
    // all until the check is over.
    await expect.poll(() => inFlight.size === 0 && Date.now() - lastActivity >= 1_000, { timeout: 30_000 }).toBe(true);
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));

    await page.getByRole('button', { name: 'Check my words' }).click();
    await expect(page.getByRole('heading', { name: 'Check your words' })).toBeVisible();
    const check = page.getByTestId('passkey-recovery-check');
    const feedback = page.getByTestId('passkey-recovery-check-feedback');
    // The next position (or the end) has replaced the answered one before the loop reads the screen again.
    const answered = async (legend: string): Promise<void> => {
      await expect(async () => {
        if (await check.isVisible()) expect((await check.locator('legend').innerText()).trim()).not.toBe(legend);
      }).toPass();
    };
    await expect(check).toBeVisible();
    const asked: number[] = [];
    let wrongTried = false;
    while (await check.isVisible()) {
      const legend = (await check.locator('legend').innerText()).trim();
      const position = Number(/(\d+)/.exec(legend)?.[1]);
      expect(position).toBeGreaterThanOrEqual(1);
      expect(position).toBeLessThanOrEqual(12);
      expect(asked).not.toContain(position);
      const expected = words[position - 1];
      const options = (await check.getByRole('button').allInnerTexts()).map((text) => text.trim());
      expect(options).toContain(expected);
      // Every option is a word of the same list: nothing on the screen gives the answer away.
      for (const option of options) expect(words).toContain(option);
      if (!wrongTried) {
        wrongTried = true;
        const wrong = options.find((option) => option !== expected) as string;
        await check.getByRole('button', { name: wrong, exact: true }).click();
        await expect(feedback).toHaveText('That is not right. Look at your paper again.');
        await expect(check.locator('legend')).toHaveText(legend);
      }
      asked.push(position);
      await check.getByRole('button', { name: expected, exact: true }).click();
      await answered(legend);
    }
    // Twelve words: the check asks RECOVERY_CHALLENGE_SIZE (3) different positions.
    expect(asked).toHaveLength(3);
    await expect(page.getByTestId('passkey-recovery-check-passed')).toHaveText(
      'You found every word, but not all at the first try. Correct those words on your paper.',
    );

    // Back to the words and a second, clean round ends with the plain confirmation.
    await page.getByRole('button', { name: 'Show the words again' }).click();
    await expect(items).toHaveCount(12);
    await page.getByRole('button', { name: 'Check my words' }).click();
    await expect(check).toBeVisible();
    const askedAgain: number[] = [];
    while (await check.isVisible()) {
      const legend = (await check.locator('legend').innerText()).trim();
      const position = Number(/(\d+)/.exec(legend)?.[1]);
      expect(askedAgain).not.toContain(position);
      askedAgain.push(position);
      await check.getByRole('button', { name: words[position - 1], exact: true }).click();
      await answered(legend);
    }
    expect(askedAgain).toHaveLength(3);
    await expect(page.getByTestId('passkey-recovery-check-passed')).toHaveText('All words you checked are correct.');
    expect(requests).toEqual([]);

    // Done closes the sheet without any further step.
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('heading', { name: 'Check your words' })).toHaveCount(0);
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);
  });

  test('a blocked passkey ends the wallet session and opens the wallet no more', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E block wallet');
    const credentialId = await device.onlyCredentialId();

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await page.getByLabel('I understand that this cannot be undone.').check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();

    // wallet-api refuses the revoked passkey; today the screen shows only the generic sentence (M-14 owns the
    // wording of this refusal).
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Something went wrong. Please try again.', { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  });

  test('a passkey wallet-api never registered is not an account', async ({ page }) => {
    test.setTimeout(120_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E unknown wallet');
    const [registered] = await device.passkeys();
    await device.clear();
    // The same key material under a credential id wallet-api has never seen.
    await device.addPasskey({
      ...registered,
      credentialId: Buffer.from(`unknown-${Date.now()}`).toString('base64'),
    });
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('This passkey is not an account')).toBeVisible({ timeout: 30_000 });
  });
});
