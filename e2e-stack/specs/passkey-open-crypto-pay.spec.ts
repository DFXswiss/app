/**
 * OpenCryptoPay of the passkey wallet: a payment link of the DFX API, scanned from the camera, paid with a method it
 * offers and the wallet serves (Lightning, Bitcoin on-chain). The only switch is wallet-api's feature `openCryptoPay`;
 * the app has none of its own and follows `features` of GET /v1/wallet/config. A position is fixed in wallet-api's code
 * per environment, so no case switches it: each reads what it finds, records it (`switch`) and follows it. DEV's profile
 * has the feature on, STG's has it off (wallet-api src/config/environments).
 *
 * The cases, each from the screen a visitor sees, then checked where it lands:
 * 1. DEV build, DEV's wallet-api: the camera reads a real pending payment link of the DFX API. On: wallet-api reads the
 *    link at the DFX API and the page shows what comes of it. Where that API offers a method the wallet serves, that is
 *    the offer: merchant, amount, time left and every such method. Where it offers none, it is the sentence that this
 *    link has no way to pay, without a new offer. Off: the send page refuses the code and nothing asks for the payment.
 *    Nothing is signed in either.
 * 2. The same pair: the link paid over Lightning to its end.
 * 3. The isolated loc build on DEV's profile (BitcoinRegtest): the link paid on-chain to its end, the transaction in the
 *    node and on the quote of the DFX API.
 * 4. The same build: after a reload the paid link is opened again from the page of its transaction, and left back to it.
 * 5. The same build: a payment whose outcome stays unknown, its bitcoin taken back from there.
 * 6. The isolated loc build on STG's profile, the feature off: wallet-api refuses the routes, the scanned link opens no
 *    OpenCryptoPay view and asks for no payment, and a scanned Bitcoin address is paid as before.
 *
 * Cases 2 to 5 run as soon as the services of the harness offer their method, and are skipped with that reason until
 * then. They need no change here, but these in other repositories:
 * - Lightning (2): the DFX API's `loc` environment (src/config/environments/loc.ts) has no Lightning for a payment link
 *   on a sell route (`sellBlockchains`), and `loc` has no stand-in for the wallet that issues the invoice.
 * - Bitcoin (3 to 5), the DFX API: src/subdomains/core/payment-link/services/payment-link-fee.service.ts gives Bitcoin
 *   no fee on `loc`, so no link offers it. With one, compose.yml has to give `api-dev-login` the regtest node of the
 *   payments and an address for them (`NODE_BTC_OUT_URL_ACTIVE`, `PAYMENT_BITCOIN_ADDRESS`).
 * - Bitcoin (3 to 5), wallet-api: src/open-crypto-pay/open-crypto-pay.ts, open-crypto-pay.service.ts beside it and
 *   src/sync/open-crypto-pay/open-crypto-pay-resolver.ts serve it on Bitcoin mainnet only; `loc` needs BitcoinRegtest.
 *
 * What the cases plant: a DFX account with a payment link and its pending payment (createUser, createPaymentLink), the
 * play money of the Spark simulator's faucet, and coins of the regtest chain. Case 5 also makes the regtest node refuse
 * the payment's transaction and moves the time of its hand-over back, because wallet-api lets the bitcoin be taken back
 * only an hour after it. The wallets, the scans, the offers, the payments and the recovery are the services' own.
 * docs/test-architecture.md says what a green run does not prove.
 *
 * Owns no route: everything happens on /wallet, which auth.spec.ts claims (registry/auth-account.ts).
 */

import type { Locator, Page } from '@playwright/test';
import { cleanupCreatedData, createPaymentLink, createUser, expect, test } from './fixtures';
import { queryRows } from './fixtures/db';
import { runSwitchSet } from './fixtures/feature-switches';
import { followWalletApiFeature } from './fixtures/follow-switch';
import { historyForm, paymentPageUrl } from './fixtures/history-form';
import { allowHostedNames, ensureLocalBuildPage, HOSTED, openWalletAt } from './fixtures/hosted-wallet';
import {
  ENV,
  fillSats,
  followAppSwitch,
  fundedWallet,
  outbox,
  paymentRow,
  preparedPayments,
  recordRequests,
  walletApiFeatureOn,
} from './fixtures/passkey-send-flow';
import {
  backToDesk as leavePage,
  expectDesk,
  glassOn,
  installPrfAuthenticator,
  loginWallet,
  openReceiveAddress,
  registerWallet,
  reloadUntilShown,
  sendAmountStep,
  sendContinue,
} from './fixtures/passkey-wallet';
import { bitcoinRpc, mempoolTxids, mineBlocks, payTo, receivedSats, receiverAddress } from './fixtures/regtest';
import {
  backToDesk,
  confirmOffer,
  expectAfterScan,
  flat,
  keepWalletAwake,
  newSparkWallet,
  readSparkOffer,
  receiveFromFaucet,
  scan,
  scanEnd,
  showOnCamera,
  SPARK_ENV,
  sparkBrowserArgs,
  sparkConfig,
  sparkSends,
  type SparkWalletPage,
} from './fixtures/spark';
import { lnurlEncode } from './fixtures/third-party';
import { waitFor, walletApiConfig, walletApiFeatures, walletDb } from './fixtures/wallet-api';
import { SIGN_IN } from './passkey-virtual-authenticator';

test.use({ launchOptions: { args: sparkBrowserArgs() } });

const FEATURE = 'openCryptoPay';
const ROUTES = '/v1/wallet/open-crypto-pay/';
const AMOUNT_CHF = 10;
const NO_METHOD = 'This payment link offers no way to pay that this wallet supports. Nothing was paid.';
/** The methods of the DFX API the wallet serves, as its offer names them. */
const LABELS: Readonly<Record<string, string>> = { Lightning: 'Lightning', Bitcoin: 'Bitcoin (on-chain)' };

type DfxOffer = {
  callback: string;
  displayName?: string;
  recipient?: { name?: string };
  transferAmounts: { method: string; available?: boolean; assets: { asset: string }[] }[];
};
type PaymentLink = { id: string; paymentId: number; code: string; offer: DfxOffer };
type Payment = {
  status: string;
  methods: { id: string; family: string; network: string; amount: string; available: boolean }[];
};

/**
 * A pending payment of AMOUNT_CHF of a new payment link, its code as the merchant's screen shows it for the DEV build,
 * and what the DFX API of the DEV pair answers to that code. Both wallet-api processes on DEV's profile read it there.
 * `device` is the environment of the build that scans it, which decides the name of the DFX API in the link.
 */
async function newPaymentLink(tag: string, device: 'dev' | 'loc'): Promise<PaymentLink> {
  const owner = await createUser({ tag, language: 'EN', kycLevel: 30, completePersonalData: true });
  const link = await createPaymentLink(owner.jwt, { tag, amount: AMOUNT_CHF, label: `e2e-${tag}` });
  if (link.paymentId === undefined) throw new Error('createPaymentLink created no pending payment');
  const path = `/v1/lnurlp/${link.uniqueId}`;
  const answer = await fetch(`${HOSTED[SPARK_ENV].frontApi}${path}`);
  if (answer.status !== 200) throw new Error(`GET ${path} of the DFX API: HTTP ${answer.status}`);
  const offer = (await answer.json()) as DfxOffer;
  // The device reads a link of the DFX API of its own environment only: https://dev.api.dfx.swiss for the DEV build, for
  // a loc build the name that API gives itself in its callback, http://localhost:3000. wallet-api refuses a callback on
  // another origin than the link's, so it reads each name where the callback has it too (LNURL_LOCAL_ORIGINS, compose.yml).
  const origin = device === 'dev' ? `https://${HOSTED[SPARK_ENV].apiHost}` : new URL(offer.callback).origin;
  return {
    id: link.uniqueId,
    paymentId: link.paymentId,
    code: `https://${HOSTED[SPARK_ENV].appHost}/pl?lightning=${lnurlEncode(`${origin}${path}`)}`,
    offer,
  };
}

/** The methods of the link the wallet serves, by the name the DFX API gives them. */
const servedMethods = ({ offer }: PaymentLink) =>
  offer.transferAmounts.filter(
    ({ method, assets }) => LABELS[method] !== undefined && assets.some(({ asset }) => asset === 'BTC'),
  );

const canPay = (link: PaymentLink, method: string): boolean =>
  servedMethods(link).some((entry) => entry.method === method && entry.available === true);

/** The newest payment wallet-api answered this page on its OpenCryptoPay routes. */
function followPayment(page: Page): () => Payment | undefined {
  let newest: Payment | undefined;
  page.on('response', async (response) => {
    if (!new URL(response.url()).pathname.startsWith(ROUTES)) return;
    const body = (await response.json().catch(() => undefined)) as Partial<Payment> | undefined;
    if (body?.status !== undefined && Array.isArray(body.methods)) newest = body as Payment;
  });
  return () => newest;
}

/** The payments of links wallet-api in DEV keeps for an account, oldest first. */
const storedPayments = (accountId: string) =>
  walletDb<{ offer_status: string; offer_error: string | null }>(
    `SELECT offer_status, offer_error FROM open_crypto_pay_payment WHERE wallet_account_id = $1 ORDER BY created_at`,
    [accountId],
    SPARK_ENV,
  );

const view = (page: Page) => page.getByTestId('passkey-send-ocp');

/** Scans the code and waits for the offer of the link. */
async function scanOffer(page: Page, link: PaymentLink) {
  await showOnCamera(link.code);
  await scan(page);
  const offer = view(page).getByTestId('passkey-ocp-offer');
  await expectAfterScan(page, offer, 120_000);
  return offer;
}

test.afterAll(async () => {
  await cleanupCreatedData();
});

test.describe('OpenCryptoPay of the passkey wallet on the DEV pair', () => {
  let wallet: SparkWalletPage;
  let stopAwake: (() => void) | undefined;
  let features: Readonly<Record<string, unknown>>;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    const config = await sparkConfig();
    test.skip(config.families?.spark !== true, `wallet-api in ${SPARK_ENV} has the spark family off`);
    features = config.features ?? {};
    test.skip(
      features.destinationCheck !== true,
      `wallet-api in ${SPARK_ENV} has its destination check off: the send page takes every code as a Bitcoin address`,
    );
    wallet = await newSparkWallet(browser, 'OpenCryptoPay');
    stopAwake = keepWalletAwake(wallet.page);
  });

  test.afterAll(async () => {
    stopAwake?.();
    await wallet?.context.close().catch(() => undefined);
  });

  test('1. a scanned payment link: its offer, or that it has no way to pay; refused while the feature is off', async () => {
    test.setTimeout(300_000);
    const on = followWalletApiFeature(features, FEATURE);
    const { page, accountId, requests } = wallet;
    const link = await newPaymentLink('ocp-offer', 'dev');
    const payment = followPayment(page);
    const since = requests.length;
    const answers = (path: string) =>
      requests.slice(since).flatMap((entry) => (entry.path.startsWith(path) ? [entry.status] : []));
    const sendsBefore = (await sparkSends(accountId)).length;

    if (!on) {
      await showOnCamera(link.code);
      await scan(page);
      expect((await scanEnd(page, 180_000)).view).toBe('alert');
      expect(answers('/v1/wallet/destination')).toEqual([400]);
      await expect(view(page)).toHaveCount(0);
      expect(answers(ROUTES)).toEqual([]);
      expect(await storedPayments(accountId)).toEqual([]);
    } else if (servedMethods(link).length === 0) {
      await showOnCamera(link.code);
      await scan(page);
      const end = await scanEnd(page, 180_000);
      expect(end.view).toBe('passkey-ocp-failed');
      expect(end.text).toContain(NO_METHOD);
      await expect(view(page).getByRole('button', { name: 'Get a new offer', exact: true })).toHaveCount(0);
      expect(answers('/v1/wallet/destination')).toEqual([200]);
      expect(await storedPayments(accountId)).toEqual([{ offer_status: 'failed', offer_error: 'noMethod' }]);
    } else {
      const offer = await scanOffer(page, link);
      await expect.poll(() => payment()?.status).toBe('offered');
      // What the merchant's DFX API says of the link, in the visitor's words.
      const merchant = link.offer.displayName ?? link.offer.recipient?.name;
      expect(merchant, 'the DFX API names the merchant').toBeTruthy();
      await expect(offer).toContainText(merchant as string);
      expect(flat(await offer.innerText())).toMatch(new RegExp(`CHF ?${AMOUNT_CHF}\\.00`));
      await expect(offer.getByRole('timer')).toHaveText(/^Valid for \d+:\d{2}$/);
      const methods = offer.getByTestId('passkey-ocp-method');
      await expect(methods).toHaveCount(servedMethods(link).length);
      for (const { method } of servedMethods(link)) {
        await expect(methods.filter({ hasText: LABELS[method] })).toHaveCount(1);
      }
      for (const { amount } of payment()?.methods ?? []) {
        await expect(methods.filter({ hasText: `${amount} sats` }).first()).toBeVisible();
      }
      expect(await storedPayments(accountId)).toEqual([{ offer_status: 'offered', offer_error: null }]);
    }

    // Nothing left the wallet: no prepared or signed payment on either network.
    expect(answers('/v1/wallet/lnurl/lookups')).toEqual([]);
    expect(await sparkSends(accountId)).toHaveLength(sendsBefore);
    expect(
      await walletDb(`SELECT txid FROM btc_outgoing_transaction WHERE wallet_account_id = $1`, [accountId], SPARK_ENV),
    ).toEqual([]);
    await backToDesk(page);
  });

  test('2. a scanned payment link paid over Lightning', async () => {
    test.setTimeout(600_000);
    test.skip(!followWalletApiFeature(features, FEATURE), `wallet-api in ${SPARK_ENV} has ${FEATURE} off`);
    const link = await newPaymentLink('ocp-lightning', 'dev');
    test.skip(!canPay(link, 'Lightning'), 'the DFX API of the harness offers no Lightning for a payment link');
    const { page, accountId } = wallet;
    await receiveFromFaucet(wallet, 50_000);
    const payment = followPayment(page);
    const sendsBefore = (await sparkSends(accountId)).length;

    const offer = await scanOffer(page, link);
    await expect.poll(() => payment()?.status).toBe('offered');
    const asked = payment()?.methods.find(({ family }) => family === 'spark')?.amount;
    await offer.getByTestId('passkey-ocp-method').filter({ hasText: LABELS.Lightning }).click();
    // The Lightning confirm step of the wallet, over exactly the amount of the chosen method.
    expect(String((await readSparkOffer(page)).amount)).toBe(asked);
    expect((await confirmOffer(page)).outcome).toBe('published');

    const sends = (await sparkSends(accountId)).slice(sendsBefore);
    expect(sends.map((send) => [send.status, send.amount_sat])).toEqual([['published', asked]]);
    await backToDesk(page);
  });
});

test.describe('OpenCryptoPay of the passkey wallet on the regtest chain', () => {
  const confirm = (review: Locator) => review.getByRole('button', { name: 'Confirm and send', exact: true }).click();

  /**
   * A funded wallet that scanned a payment link and chose Bitcoin: its review, not confirmed. Skips the case, with the
   * reason, while a service of the harness does not offer that method.
   */
  async function reviewOnChain(page: Page, tag: string) {
    test.skip(!followWalletApiFeature(await walletApiFeatures('locdev'), FEATURE), `wallet-api has ${FEATURE} off`);
    const link = await newPaymentLink(tag, 'loc');
    test.skip(!canPay(link, 'Bitcoin'), 'the DFX API of the harness offers no Bitcoin for a payment link');
    const { accountId } = await fundedWallet(page, 'OpenCryptoPay on-chain');
    const payment = followPayment(page);

    const offer = await scanOffer(page, link);
    await expect.poll(() => payment()?.status).toBe('offered');
    const method = payment()?.methods.find(({ family }) => family === 'bitcoin');
    test.skip(method?.network !== 'BitcoinRegtest', 'wallet-api serves the Bitcoin method on Bitcoin mainnet only');
    await offer.getByTestId('passkey-ocp-method').filter({ hasText: LABELS.Bitcoin }).click();
    const review = view(page).getByTestId('passkey-ocp-review');
    await expect(review).toContainText(`${method?.amount} sats`, { timeout: 60_000 });
    await expect(review.getByRole('timer')).toHaveText(/^Valid for \d+:\d{2}$/);
    return { accountId, link, review };
  }

  /** The DFX API took the signed transaction and broadcast it: the page says paid, with its ID. */
  async function paidTxid(page: Page): Promise<string> {
    const paid = view(page).getByTestId('passkey-ocp-paid');
    await expect(paid).toBeVisible({ timeout: 120_000 });
    const [txid] = /[0-9a-f]{64}/.exec(await paid.innerText()) ?? [];
    expect(await mempoolTxids()).toContain(txid);
    return txid as string;
  }

  /** From the desk through the history to the page of the one payment on its way, and there to its state. */
  async function reopenFromTransaction(page: Page, txid: string): Promise<void> {
    const row = paymentRow(page);
    await reloadUntilShown(page, row);
    await row.click();
    const reopen = page.getByRole('button', { name: 'Show the state of this payment', exact: true });
    await expect(reopen).toBeVisible({ timeout: 30_000 });
    // With opaque links the address names no txid; the page does in either form.
    await expect(page).toHaveURL(paymentPageUrl(await historyForm(ENV), txid));
    await expect(page.getByText(txid, { exact: true })).toBeVisible();
    await reopen.click();
  }

  test('3. a scanned payment link paid on the Bitcoin network', async ({ page }) => {
    test.setTimeout(600_000);
    const { link, review } = await reviewOnChain(page, 'ocp-bitcoin');
    await confirm(review);
    const txid = await paidTxid(page);
    const quotes = await waitFor(
      'the DFX API to keep the transaction on the quote',
      () => queryRows<{ txId: string }>(`SELECT "txId" FROM payment_quote WHERE "paymentId" = $1`, [link.paymentId]),
      (rows) => rows.some((row) => row.txId !== null),
    );
    expect(quotes.map((row) => row.txId)).toContain(txid);
  });

  test('4. a paid link opened again from the page of its transaction after a reload', async ({ page }) => {
    test.setTimeout(600_000);
    const { accountId, review } = await reviewOnChain(page, 'ocp-reopened');
    await confirm(review);
    const txid = await paidTxid(page);
    await view(page).getByRole('button', { name: 'Done', exact: true }).click();
    await expectDesk(page);

    // The text of the link is gone with the page. The wallet stays open only with both switches of the reload.
    const reloadOn = followAppSwitch('walletReload') && (await walletApiFeatureOn('sessionReloadSecret'));
    await page.reload();
    if (!reloadOn) {
      await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 60_000 });
      await loginWallet(page);
    }
    await expectDesk(page);
    await reopenFromTransaction(page, txid);
    await expect(page.getByTestId('passkey-ocp-paid')).toContainText(txid, { timeout: 30_000 });
    // It is only shown: nothing is paid a second time.
    await expect(page.getByRole('button', { name: 'Get a new offer', exact: true })).toHaveCount(0);

    // The way back leads to the transaction it was opened from: the arrow of the glass design, Done without it.
    await page.getByRole('button', { name: glassOn() ? 'Back' : 'Done', exact: true }).click();
    await expect(page.getByTestId('passkey-ocp-paid')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Show the state of this payment', exact: true })).toBeVisible();
    await expect(page).toHaveURL(paymentPageUrl(await historyForm(ENV), txid));
    await expect(page.getByText(txid, { exact: true })).toBeVisible();
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
  });

  test('5. the bitcoin of a payment taken back after its outcome stayed unknown', async ({ page }) => {
    test.setTimeout(600_000);
    const { accountId, review } = await reviewOnChain(page, 'ocp-recovered');
    // The node takes this one transaction for one that pays too little: the DFX API's broadcast fails after it claimed
    // the quote, and its answer does not say whether the transaction is out (DFX_REFUSED_BEFORE_BROADCAST of wallet-api).
    const txid = (await preparedPayments(accountId)).at(-1)?.txid as string;
    await bitcoinRpc('prioritisetransaction', [txid, 0, -1_000_000]);
    await confirm(review);
    await expect(view(page).getByTestId('passkey-ocp-unknown')).toBeVisible({ timeout: 120_000 });
    await expect(view(page).getByRole('button', { name: 'Get a new offer', exact: true })).toHaveCount(0);
    await expect(view(page).getByRole('button', { name: 'Take the bitcoin back', exact: true })).toHaveCount(0);
    expect(await mempoolTxids()).not.toContain(txid);

    // An hour without a hand-over later (HANDOVER_SETTLE_SQL of wallet-api) the bitcoin may be taken back.
    const moved = await walletDb(
      `UPDATE btc_outgoing_transaction
          SET handover_sent_at = handover_sent_at - interval '2 hours', handover_until = LEAST(handover_until, now())
        WHERE wallet_account_id = $1 AND txid = $2 AND status = 'queued' AND handover_sent_at IS NOT NULL
        RETURNING txid`,
      [accountId, txid],
      ENV,
    );
    expect(moved).toEqual([{ txid }]);
    await view(page).getByRole('button', { name: 'Done', exact: true }).click();
    await expectDesk(page);
    await reopenFromTransaction(page, txid);
    await page.getByRole('button', { name: 'Take the bitcoin back', exact: true }).click();
    const recovery = page.getByTestId('passkey-ocp-review');
    await expect(recovery).toContainText('Your bitcoin goes back to an address of your own wallet.', {
      timeout: 60_000,
    });
    await confirm(recovery);
    const progress = page.getByTestId('passkey-ocp-progress');
    await expect(progress).toHaveText('Your bitcoin is on its way back to your wallet…', { timeout: 60_000 });
    const sent = await waitFor(
      'the transaction that takes the bitcoin back to be broadcast',
      () => outbox(accountId),
      (rows) => rows.some((row) => row.replaces_txid === txid && row.status === 'broadcast'),
    );
    const back = sent.find((row) => row.replaces_txid === txid)?.txid;
    expect(await mempoolTxids()).toContain(back);
    await mineBlocks(1);
    await expect(page.getByTestId('passkey-ocp-recovered')).toContainText(
      'Your bitcoin is back in your wallet. The merchant was not paid.',
      { timeout: 120_000 },
    );
    expect(await mempoolTxids()).not.toContain(txid);
  });

  // STG's profile offers one network, BitcoinRegtest, which only a build of the test switch set pays on
  // (CONTRIBUTING.md, "The switch set of a run"); elsewhere the case is not declared.
  if (runSwitchSet() === 'test') {
    test('6. with the feature off no payment link is read, and a scanned Bitcoin address is paid as before', async ({
      page,
    }) => {
      test.setTimeout(600_000);
      const { features } = (await walletApiConfig('locstg')) as { features: Record<string, unknown> };
      test.skip(
        followWalletApiFeature(features, FEATURE),
        `wallet-api on STG's profile has ${FEATURE} on: no wallet-api of the harness runs without it`,
      );
      const api = process.env.E2E_WALLET_API_LOCSTG_URL ?? 'http://wallet-api-locstg:3000';
      const refused = await fetch(`${api}${ROUTES}payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect([refused.status, ((await refused.json()) as { code?: string }).code]).toEqual([
        403,
        'WalletFeatureDisabled',
      ]);

      await allowHostedNames(page);
      await installPrfAuthenticator(page);
      await openWalletAt(page, await ensureLocalBuildPage('locstg'));
      await registerWallet(page, 'OpenCryptoPay off');
      const own = await openReceiveAddress(page);
      await leavePage(page, 'Receive');
      await payTo(own, 300_000);
      await mineBlocks(1);
      await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance/ }), 180_000);

      const link = await newPaymentLink('ocp-off', 'loc');
      const asked = recordRequests(page, [ROUTES]);
      await showOnCamera(link.code);
      await scan(page);
      // wallet-api's destination check refuses the code; without that check the camera page takes a Bitcoin address only.
      const refusal = followWalletApiFeature(features, 'destinationCheck')
        ? page.getByRole('alert').first()
        : page.getByText('This is not a valid Bitcoin address.', { exact: true });
      await expectAfterScan(page, refusal, 60_000);
      await expect(view(page)).toHaveCount(0);
      await backToDesk(page);

      const destination = await receiverAddress();
      await showOnCamera(destination);
      await scan(page);
      const step = sendAmountStep(page);
      await expect(step).toBeVisible({ timeout: 60_000 });
      await fillSats(step, 15_000);
      await sendContinue(step).click();
      const review = page.getByTestId('passkey-send-review');
      const confirm = review.getByRole('button', { name: 'Confirm and send' });
      const syncing = page.getByTestId('passkey-send-review-error');
      // Until the sync service has read the new addresses, wallet-api asks to try again, and so does the visitor.
      await expect(async () => {
        await expect(confirm.or(syncing)).toBeVisible({ timeout: 30_000 });
        if (await confirm.isVisible()) return;
        await expect(syncing).toContainText('still being synchronised');
        await page.getByRole('button', { name: 'Try again' }).click();
        await expect(confirm).toBeVisible({ timeout: 10_000 });
      }).toPass({ timeout: 120_000, intervals: [5_000] });
      await confirm.click();
      await expect(page.getByTestId('passkey-send-done').getByRole('status')).toHaveText('Payment sent', {
        timeout: 60_000,
      });
      await expect.poll(() => receivedSats(destination), { timeout: 60_000 }).toBe(15_000);
      expect(asked).toEqual([]);
    });
  }
});
