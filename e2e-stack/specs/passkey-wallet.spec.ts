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
 * confirmation), more than the balance, an address of another network, the passkey status and a diagnostic from
 * Settings, the recovery phrase checked against the shown address, the DFX Ultra explanation and setup choice opened
 * from Settings (the stack builds with loc.json, where the switch `ultra` is on), blocking the passkey, wallet-api
 * unreachable at login, a passkey wallet-api never registered, a new wallet opened through an invitation link signing
 * in to DFX at once, and an invitation the server already has signing in no more on its own while a new invitation
 * link does again, also over an open DFX session of another account. The texts are those of M-14: the entry wording
 * of the choice, and for wallet-api's answers the sentence of their code (unreachable, blocked passkey, unknown
 * passkey, another network, a failure without a sentence of its own), never the raw message, and the code of such
 * a failure in the next diagnostic.
 *
 * What the tests plant: in wallet-api only a gap in the EUR price series (the failing price source), and one test
 * lets wallet-api's diagnostic table refuse new rows for a moment (a constraint it drops again) to get a real 500;
 * the invitation cases add referrers and their invitation wallets to the DFX database (fixtures/invitation.ts). The
 * starting state of a payment test is a payment from the funding wallet of the regtest chain to the address the
 * wallet shows (fixtures/regtest.ts), and blocks the
 * test mines. Outcomes are checked on the screen first, then where they land: wallet-api's tables and the
 * chain.
 *
 * Not covered here (see docs/test-architecture.md, reality declaration "wallet-api in the harness"):
 * - Spark, Lightning, EVM, LNURL and ENS lookups: switched off in wallet-api's loc environment
 *   (403 WalletFamilyDisabled / LookupDisabled), as in every deployed environment; nothing to mock yet.
 * - Bitcoin mainnet and testnet4: the app uses regtest on the loc relying party.
 * - Fee estimates: regtest has none, wallet-api answers its fallback rates.
 */

import {
  completeMailLogin,
  expect,
  gotoWithSession,
  isolateFromExternalHosts,
  requestMailLogin,
  test,
  testEmail,
  trackRow,
  waitForRow,
} from './fixtures';
import { cleanupCreatedData } from './fixtures/factories';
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
  walletPage,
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
  resetPriceSeries,
  setPriceMockMode,
  setWalletApiReachable,
  walletDb,
  whilePriceSeries,
  whilePriceSource,
  whileWalletApiUnreachable,
  waitForSyncJobError,
} from './fixtures/wallet-api';
import { createInvitationWallet, expectWalletInvitation } from './fixtures/invitation';
import { ensurePasskeyPage, PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

test.describe('Passkey wallet with wallet-api', () => {
  // A test that timed out inside whileWalletApiUnreachable, whilePriceSource or whilePriceSeries may not have reached
  // its finally; every test starts with wallet-api reachable and the price source answering.
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
    await resetPriceSeries();
  });

  test('wallet-api runs in the stack and offers Bitcoin only', async () => {
    const config = await walletApiGet('/v1/wallet/config');
    expect(config.status).toBe(200);
    expect((config.body as { families: unknown }).families).toEqual({ bitcoin: true, spark: false, evm: false });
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
    // The failing price series waits for a run of the sync service's series jobs (every 10 minutes), the three
    // failures of the current price each for one of its price job (every 30 seconds).
    test.setTimeout(1_500_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E receive wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    const txid = await payTo(address, 100_000);
    const history = page.getByRole('region', { name: 'History' });
    const received = history
      .getByRole('button')
      .filter({ hasText: 'Received Bitcoin' })
      .filter({ hasText: '+0.001 BTC' });
    await reloadUntilShown(page, received.filter({ hasText: 'Unconfirmed' }));
    // The total is valued at the price mock's BTC price: 100 000 sats at 72 514.31 CHF/BTC = 72.51 CHF, marked as
    // the test value of a regtest coin.
    await expect(
      page.getByRole('button', { name: /^Total balance 72 \.51 CHF Test value at the Bitcoin price$/ }),
    ).toBeVisible();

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
    // series the sync service keeps per period. The visitor shows the chart and picks 1D.
    await page.getByRole('button', { name: 'Show wallet' }).click();
    await page.getByRole('button', { name: '1D', exact: true }).click();
    await expect(page.getByRole('button', { name: '1D', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: /^Total balance 77 \.81 €/ })).toBeVisible({ timeout: 30_000 });

    // The price source fails in each known way (HTTP 500, a malformed answer, CoinGecko's rate limit) for the price
    // series: the sync service stores nothing and keeps the points it has, so a reload still values the wallet. It
    // asks for a series only while that lacks points, so each EUR series gets a gap first. All series jobs run
    // together, every 10 minutes; each gets another failure.
    const failingSeries = [
      { period: '1d', days: '1', mode: 'error', gap: ['14 hours', '10 hours'], kept: ['9 hours', '1 hour'] },
      { period: '1w', days: '7', mode: 'malformed', gap: ['4 days', '3 days'], kept: ['2 days', '6 hours'] },
      { period: '1m', days: '30', mode: 'rate-limited', gap: ['18 days', '12 days'], kept: ['10 days', '2 days'] },
    ] as const;
    const now = new Date();
    const eurPoints = (period: string, [from, to]: readonly [string, string]): Promise<unknown[]> =>
      walletDb(
        `SELECT "time", price FROM price_point WHERE currency = 'eur' AND resolution = $1
           AND "time" BETWEEN $2::timestamptz - $3::interval AND $2::timestamptz - $4::interval ORDER BY "time"`,
        [period, now, from, to],
      );
    const keptBefore = await Promise.all(failingSeries.map(({ period, kept }) => eurPoints(period, kept)));
    for (const points of keptBefore) expect(points.length).toBeGreaterThan(0);
    const removed: Record<string, unknown>[] = [];
    try {
      await whilePriceSeries(Object.fromEntries(failingSeries.map(({ days, mode }) => [days, mode])), async () => {
        for (const { period, gap } of failingSeries) {
          const points = await walletDb(
            `DELETE FROM price_point WHERE currency = 'eur' AND resolution = $1
               AND "time" BETWEEN $2::timestamptz - $3::interval AND $2::timestamptz - $4::interval RETURNING *`,
            [period, now, ...gap],
          );
          removed.push(...points);
          expect(points.length).toBeGreaterThan(0);
        }
        const [error, malformed, rateLimited] = await Promise.all(
          failingSeries.map(({ period }) => waitForSyncJobError(`price-history-${period}`, null, 660_000)),
        );
        expect(error).toContain('eur: price-mock answered 500');
        expect(malformed).toContain('eur: ');
        expect(malformed).not.toContain('answered');
        expect(rateLimited).toContain('eur: price-mock answered 429');
        for (const [index, { period, gap, kept }] of failingSeries.entries()) {
          expect(await eurPoints(period, gap)).toEqual([]);
          expect(await eurPoints(period, kept)).toEqual(keptBefore[index]);
        }
        await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 77 \.81 €/ }));
      });
    } finally {
      // The next run of the jobs, up to 10 minutes away, would fill the gaps; another run of this case needs the
      // points at once.
      await walletDb(
        `INSERT INTO price_point SELECT * FROM json_populate_recordset(NULL::price_point, $1::json)
           ON CONFLICT DO NOTHING`,
        [JSON.stringify(removed)],
      );
    }

    // The same failures for the current price: wallet-api keeps what it stored, so a reload still values the wallet,
    // and its price route still answers the stored price.
    await whilePriceSource('error', async () => {
      let quoteError: string | null = null;
      for (const mode of ['error', 'malformed', 'rate-limited'] as const) {
        await setPriceMockMode(mode);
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

  // M-14: wallet-api answers a destination of another Bitcoin network with 400 DestinationWrongNetwork; the app shows
  // the sentence of that code (never the code or wallet-api's message) and nothing is prepared or sent.
  test('an address of another Bitcoin network is refused with its own sentence', async ({ page }) => {
    test.setTimeout(240_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E network wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 50_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount());
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 36 \.26 CHF/ }));
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    // A mainnet address (BIP-173 test vector) on the regtest wallet.
    const amount = await openSendAmount(page, 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
    await amount.getByLabel('Amount (sats)').fill('10000');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByText('This address belongs to another Bitcoin network.', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('The payment could not be prepared', { exact: true })).toBeVisible();
    await expect(page.getByText(/DestinationWrongNetwork|statusCode/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Confirm and send' })).toHaveCount(0);

    expect(await outgoingTransactions(account!.wallet_account_id)).toEqual([]);
  });

  test('login while wallet-api is unreachable shows an error and works once it is back', async ({ page }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E outage wallet');
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });

    // The login's first request to wallet-api (authenticate/begin) meets front-api's 503 for an unreachable
    // wallet-api: M-14 names the unreachable wallet service, never the raw answer.
    await whileWalletApiUnreachable(async () => {
      await page.getByRole('button', { name: 'Log in' }).click();
      await expect(page.getByRole('alert')).toHaveText(
        'The wallet service cannot be reached right now. Your bitcoin is safe. Check your connection and try again in a moment.',
        { timeout: 30_000 },
      );
      await expect(page.getByText(/50[23]|Bad Gateway|Service Unavailable/)).toHaveCount(0);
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

  // M-14: a failure whose code has no sentence of its own shows the general sentence, never the code; the next
  // diagnostic sends that code once as a failure record of its own.
  test('a failure without a sentence of its own shows the general sentence and its code goes to the next diagnostic', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E failure record wallet');
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await page.getByRole('button', { name: 'Settings' }).click();

    // For a moment wallet-api cannot store a diagnostic: a constraint that every new row breaks makes its insert fail,
    // and wallet-api answers 500 InternalServerError, a code without a sentence of its own.
    await walletDb(`ALTER TABLE passkey_diagnostic ADD CONSTRAINT e2e_refuse_diagnostic CHECK (false) NOT VALID`);
    try {
      await page.getByRole('button', { name: 'Record a diagnostic' }).click();
      await expect(
        page.getByText('Something went wrong. Your bitcoin is safe. Please try again.', { exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(/InternalServerError|statusCode/)).toHaveCount(0);
    } finally {
      await walletDb(`ALTER TABLE passkey_diagnostic DROP CONSTRAINT IF EXISTS e2e_refuse_diagnostic`);
    }

    // wallet-api stores again: the diagnostic and, once, the failure record with the code.
    await page.getByRole('button', { name: 'Record a diagnostic' }).click();
    await expect(page.getByText('Diagnostic recorded.')).toBeVisible({ timeout: 30_000 });
    const failures = await walletDb<{ stage: string; outcome: string; error_name: string }>(
      `SELECT payload->>'stage' AS stage, payload->>'outcome' AS outcome, payload->>'errorName' AS error_name
         FROM passkey_diagnostic WHERE wallet_account_id = $1 AND payload->>'stage' = 'Error'`,
      [account!.wallet_account_id],
    );
    expect(failures).toEqual([{ stage: 'Error', outcome: 'Failure', error_name: 'InternalServerError' }]);
    const all = await walletDb<{ n: number }>(
      `SELECT count(*)::int AS n FROM passkey_diagnostic WHERE wallet_account_id = $1`,
      [account!.wallet_account_id],
    );
    expect(all[0].n).toBe(2);

    // Sent once: the next diagnostic carries no failure record.
    await page.getByRole('button', { name: 'Record a diagnostic' }).click();
    await expect
      .poll(
        async () =>
          (
            await walletDb<{ n: number }>(
              `SELECT count(*)::int AS n FROM passkey_diagnostic WHERE wallet_account_id = $1`,
              [account!.wallet_account_id],
            )
          )[0].n,
        { timeout: 30_000 },
      )
      .toBe(3);
    const after = await walletDb<{ n: number }>(
      `SELECT count(*)::int AS n FROM passkey_diagnostic WHERE wallet_account_id = $1 AND payload->>'stage' = 'Error'`,
      [account!.wallet_account_id],
    );
    expect(after[0].n).toBe(1);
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

  test('DFX Ultra opens from Settings of the unlocked wallet: explanation, both setups and the summary', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E ultra wallet');

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'DFX Ultra' }).click();
    await expect(page).toHaveURL(/\/wallet\/ultra(\?|$)/);
    const ultra = walletPage(page, 'DFX Ultra');
    await expect(page.getByRole('heading', { level: 1, name: 'DFX Ultra' })).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // The explanation: the 2-of-3 model and who signs what.
    const intro = ultra.getByTestId('passkey-ultra-intro');
    await expect(intro.getByRole('heading', { name: 'A separate high-security wallet' })).toBeVisible();
    await expect(intro.getByRole('list', { name: 'The three keys' }).getByRole('listitem')).toHaveText([
      'Your key 1',
      'Your key 2',
      'DFX key',
    ]);
    await expect(intro.getByText('Both of your own keys sign. DFX does not sign transfers.')).toBeVisible();
    await expect(
      intro.getByText(
        'One of your keys signs together with DFX. DFX co-signs only a sale paid out to your own bank account.',
      ),
    ).toBeVisible();

    // The setup choice: nothing chosen, Continue disabled; the recommended setup first.
    await ultra.getByRole('button', { name: 'Choose your setup' }).click();
    await expect(ultra.getByRole('heading', { name: 'Choose your setup' })).toBeFocused();
    const setups = ultra.getByRole('group', { name: 'Choose your setup' }).getByRole('button');
    await expect(setups).toHaveCount(2);
    await expect(setups.nth(0)).toContainText('DFX key + two hardware wallets');
    await expect(setups.nth(0)).toContainText('Recommended');
    await expect(setups.nth(1)).toContainText('DFX key + one hardware wallet + your passkey wallet');
    await expect(setups.nth(1)).toContainText('This setup does not meet the recommended maximum security standard.');
    await expect(ultra.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();

    // The recommended setup: its three keys, no warning, activation not available yet.
    await setups.nth(0).click();
    await expect(setups.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await ultra.getByRole('button', { name: 'Continue', exact: true }).click();
    let summary = ultra.getByTestId('passkey-ultra-summary');
    await expect(summary.getByRole('heading', { name: 'Your setup' })).toBeFocused();
    await expect(summary.getByRole('listitem')).toHaveText([
      'Hardware wallet 1 (Ledger, Trezor or BitBox)',
      'Hardware wallet 2 (Ledger, Trezor or BitBox)',
      'DFX key',
    ]);
    await expect(summary.getByRole('note')).toHaveCount(0);
    await expect(summary.getByText('Activating DFX Ultra is not available yet.')).toBeVisible();
    await expect(summary.getByRole('button', { name: 'Activate DFX Ultra' })).toBeDisabled();

    // Change setup keeps the choice; the passkey setup carries its warning into the summary.
    await summary.getByRole('button', { name: 'Change setup' }).click();
    await expect(setups.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await setups.nth(1).click();
    await ultra.getByRole('button', { name: 'Continue', exact: true }).click();
    summary = ultra.getByTestId('passkey-ultra-summary');
    await expect(summary.getByRole('listitem')).toHaveText([
      'Hardware wallet (Ledger, Trezor or BitBox)',
      'Your passkey wallet',
      'DFX key',
    ]);
    await expect(summary.getByRole('note')).toHaveText(
      'This setup does not meet the recommended maximum security standard.',
    );
    await expect(summary.getByRole('button', { name: 'Activate DFX Ultra' })).toBeDisabled();

    // Back walks through the steps and leaves DFX Ultra only from the explanation; Settings takes the focus again.
    await ultra.getByRole('button', { name: 'Back' }).click();
    await expect(ultra.getByRole('heading', { name: 'Choose your setup' })).toBeFocused();
    await expect(setups.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await ultra.getByRole('button', { name: 'Back' }).click();
    await expect(ultra.getByTestId('passkey-ultra-intro')).toBeVisible();
    await ultra.getByRole('button', { name: 'Back' }).click();
    await expectDesk(page);
    await expect(page).toHaveURL(/\/wallet(\?|$)/);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused();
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

    // wallet-api refuses the revoked passkey (401 PasskeyCredentialRevoked, wrapped by the wallet package as
    // passkey-refused): M-14 names the blocked passkey.
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'This passkey was blocked. Log in with another passkey of this wallet.',
      { timeout: 30_000 },
    );
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  });

  test('a passkey wallet-api never registered does not belong to a DFX wallet', async ({ page }) => {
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
    await expect(page.getByText('This passkey does not belong to a DFX wallet')).toBeVisible({ timeout: 30_000 });
    // The card offers the new wallet in the M-14 wording.
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible();
  });
});

// An invitation link (?invite=<wallet name>) on the passkey wallet: as soon as the new wallet is open, it signs in to
// DFX with the invitation wallet, and the API records the new account as the referrer's confirmed wallet invitation.
test.describe('Passkey wallet through an invitation link', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('a new passkey wallet signs in to DFX at once as an invitation of the referrer', async ({ page }) => {
    test.setTimeout(180_000);
    await setWalletApiReachable(true);
    const { referrer, walletName } = await createInvitationWallet('passkey-invite-referrer');
    await installPrfAuthenticator(page);

    const signIn = page.waitForResponse(
      (response) => {
        const request = response.request();
        return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth';
      },
      { timeout: 60_000 },
    );
    await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
    await registerWallet(page, 'E2E invitation wallet');

    // no buy or sell: the open wallet signs in on its own
    const response = await signIn;
    expect(response.ok(), `POST /v1/auth returned ${response.status()}`).toBe(true);
    const body = response.request().postDataJSON() as { address: string; wallet?: unknown };
    expect(body.wallet).toBe(walletName);

    const user = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [body.address],
      20000,
    );
    trackRow('user_data', user.userDataId);
    await expectWalletInvitation(user.userDataId, referrer.userDataId);
  });

  test('a delivered invitation signs in no more on its own, a new invitation link does again', async ({ page }) => {
    test.setTimeout(240_000);
    await setWalletApiReachable(true);
    const { walletName } = await createInvitationWallet('passkey-invite-delivered-referrer');
    const { walletName: nextWalletName } = await createInvitationWallet('passkey-invite-next-referrer');
    await installPrfAuthenticator(page);
    const signIns: { address: string; wallet?: unknown }[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth')
        signIns.push(request.postDataJSON() as { address: string; wallet?: unknown });
    });

    await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
    await registerWallet(page, 'E2E delivered invitation wallet');
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    expect(signIns[0].wallet).toBe(walletName);
    const user = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [signIns[0].address],
      20000,
    );
    trackRow('user_data', user.userDataId);

    // Without a DFX session, the same link opens the wallet again: the invitation reached the server, so the open
    // wallet no longer signs in on its own (a sign-in for Buy or Sell still would).
    await page.evaluate(() => window.localStorage.removeItem('dfx.authenticationToken'));
    await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
    await loginWallet(page);
    // The desk signs in for a pending invitation at its first idle moment, before a visitor can use Settings: once a
    // reload of the data has finished, the desk has been idle, and a sign-in it would start has been sent.
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    expect(signIns).toHaveLength(1);

    // a link with another invitation is not delivered yet: the open wallet signs in for it
    await page.evaluate(() => window.localStorage.removeItem('dfx.authenticationToken'));
    await openWallet(page, `/wallet?invite=${encodeURIComponent(nextWalletName)}`);
    await loginWallet(page);
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(2);
    expect(signIns[1].wallet).toBe(nextWalletName);
  });

  test("an open DFX session of another account does not hold back the passkey wallet's invitation", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await setWalletApiReachable(true);
    const { referrer, walletName } = await createInvitationWallet('passkey-invite-over-session-referrer');
    await installPrfAuthenticator(page);

    // a mail sign-in has opened a DFX session of the mail account in this browser
    const email = testEmail('passkey-invite-over-session');
    await requestMailLogin(email);
    const mailSession = await completeMailLogin(email);
    const mailAccount = await waitForRow<{ id: number }>(`SELECT id FROM user_data WHERE mail = $1`, [email], 20000);
    trackRow('user_data', mailAccount.id);
    await ensurePasskeyPage();

    const signIn = page.waitForResponse(
      (response) => {
        const request = response.request();
        return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth';
      },
      { timeout: 60_000 },
    );
    await gotoWithSession(
      page,
      `${PASSKEY_PAGE_ORIGIN}/wallet?invite=${encodeURIComponent(walletName)}&lang=en`,
      mailSession,
    );
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await registerWallet(page, 'E2E invitation over a session');

    // the passkey wallet signs in for the invitation on its own, over the mail account's session
    const response = await signIn;
    expect(response.ok(), `POST /v1/auth returned ${response.status()}`).toBe(true);
    const body = response.request().postDataJSON() as { address: string; wallet?: unknown };
    expect(body.wallet).toBe(walletName);
    const user = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [body.address],
      20000,
    );
    trackRow('user_data', user.userDataId);
    await expectWalletInvitation(user.userDataId, referrer.userDataId);
  });

  test('the link an in-app browser hands to the system browser keeps the invitation', async ({ browser, page }) => {
    test.setTimeout(180_000);
    await setWalletApiReachable(true);
    const { referrer, walletName } = await createInvitationWallet('passkey-invite-in-app-referrer');
    await ensurePasskeyPage();

    // the invitation link opens in a messenger's in-app browser, which has no passkeys and its own storage
    const inApp = await browser.newContext();
    try {
      const inAppPage = await inApp.newPage();
      await isolateFromExternalHosts(inAppPage);
      await inAppPage.addInitScript(() => {
        Object.defineProperty(navigator, 'userAgent', { configurable: true, value: `${navigator.userAgent} Telegram` });
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async (text: string) => {
              (window as unknown as { __copiedLink?: string }).__copiedLink = text;
            },
          },
        });
      });
      await inAppPage.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?invite=${encodeURIComponent(walletName)}&lang=en`);
      await expect(inAppPage.getByText('Open this page in your browser')).toBeVisible({ timeout: 30_000 });
      // the address bar no longer shows the invitation: it lives in the in-app browser's storage
      expect(new URL(inAppPage.url()).searchParams.get('invite')).toBeNull();
      await inAppPage.getByRole('button', { name: 'Copy link' }).click();
      await expect(inAppPage.getByRole('button', { name: 'Copied' })).toBeVisible();
      const copied = await inAppPage.evaluate(() => (window as unknown as { __copiedLink?: string }).__copiedLink);
      expect(new URL(copied ?? '').searchParams.get('invite')).toBe(walletName);

      // the visitor pastes the link into the system browser: another storage, with the passkey
      await installPrfAuthenticator(page);
      const signIn = page.waitForResponse(
        (response) => {
          const request = response.request();
          return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth';
        },
        { timeout: 60_000 },
      );
      const target = new URL(copied ?? '');
      target.searchParams.set('lang', 'en');
      await page.goto(target.toString());
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
      await registerWallet(page, 'E2E invitation from an in-app browser');

      const response = await signIn;
      expect(response.ok(), `POST /v1/auth returned ${response.status()}`).toBe(true);
      const body = response.request().postDataJSON() as { address: string; wallet?: unknown };
      expect(body.wallet).toBe(walletName);
      const user = await waitForRow<{ userDataId: number }>(
        `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
        [body.address],
        20000,
      );
      trackRow('user_data', user.userDataId);
      await expectWalletInvitation(user.userDataId, referrer.userDataId);
    } finally {
      await inApp.close();
    }
  });
});
