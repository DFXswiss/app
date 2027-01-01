/**
 * Lightning and Spark of the passkey wallet, run on the DEV pair of the harness, whose sync service runs wallet-api's
 * Spark simulator (`wallet-sync-dev`, compose.yml, the test-only entrypoint `sync-hermetic` of wallet-api's build target
 * `e2e`; e2e-stack/README.md, "Spark in DEV"): the DEV build of the app on http://localhost:3003, front-api-dev,
 * wallet-api in DEV with its own database and its sync service. Nothing leaves the sandbox network; the simulator's
 * money is play money in its own ledger.
 *
 * Spark is on exactly when wallet-api's config has the spark family on: the app has no switch of its own for it. Every
 * case reads wallet-api in DEV first and follows what it finds: without the spark family nothing here runs; the cases
 * that scan a code to pay need wallet-api's destination check (`features.destinationCheck`), as the send page otherwise
 * takes every scanned text as a Bitcoin address; the cases of a Lightning address or an LNURL-pay need its LNURL lookup
 * (`walletLookups.lnurl`), without which its destination check refuses such a code; the passkey confirmation needs
 * `transactionPasskeyConfirmation` and the e-mail account `emailPasswordLogin`. While one of them is off, the case is
 * skipped with that reason; the payment link case runs in both positions of `openCryptoPay`, and cases 12 to 15 never
 * skip for a switch but the spark family: they follow each position (below).
 *
 * Owns no route: everything happens on /wallet, which auth.spec.ts claims (registry/auth-account.ts).
 *
 * Two wallets, A and R, two devices with two accounts; case 3 adds a third for its wrong key. In the glass design, which
 * has no invoice form, R and the wallet that pays the others show the look without glass (fixtures/spark.ts); every
 * wallet under test shows the glass design. The cases, each from the
 * screen a visitor sees, with the visitor's action, checked on the screen and then in what arrived (the receiver's screen, the third-party server,
 * wallet-api's rows):
 * 1. receive by a Lightning invoice in sats and one in CHF, which the simulator's faucet pays (the visitor describes
 *    them `faucet`), until the screen says paid by itself; the Lightning balance in sats and CHF and the history (in the
 *    glass design: two payments to the wallet's Spark address, and no invoice form on Receive);
 * 2. send by a QR code rendered as an image and played as the camera: a BOLT11 invoice of R, BIP-21 with
 *    `lightning=`, R's Spark address; a plain Bitcoin address is labelled on-chain;
 * 3. the passkey confirmation of a Lightning send (wallet-api feature `transactionPasskeyConfirmation`, the DFX
 *    TransactionConfirmer of the session): the right passkey pays; a wrong key is refused and nothing is signed;
 * 4. an e-mail account confirms its Lightning send with its wallet password (no passkey on the device);
 * 5. unfinished payments: taken up only with the record this device holds; without it the row can only be declined;
 * 6. the refusal of an invoice that expired before it was scanned;
 * 7. a third-party LNURL server (a stand-in of the browser, fixtures/third-party.ts): a Lightning address and a plain
 *    LNURL-pay, whose invoice the device fetches itself and pays exactly; an LNURL-pay over plain http is refused and
 *    never asked;
 * 8. a DFX payment link (OpenCryptoPay) that has no payment, scanned from the camera. While wallet-api's feature
 *    `openCryptoPay` is off, its destination check refuses the link and nothing is asked for or created; while it is on,
 *    the OpenCryptoPay view says that there is nothing to pay. Nothing is signed. A link with a payment is
 *    passkey-open-crypto-pay.spec.ts;
 * 9. the wallet's own Lightning address on Receive (wallet-api feature `lightningAddress`): its QR code decodes to the
 *    DEV build's `https://<app host>/pl?lightning=` link with the LNURL of `https://<domain>/.well-known/lnurlp/<name>`,
 *    and Copy hands over the plain address; that link, opened as a phone camera opens it, shows the address on /pl with
 *    Open in a Lightning wallet and asks the address domain nothing. The harness registers the address under the DEV
 *    build's own domain `dev.dfx.swiss` (compose.yml, wallet-sync-dev); the case is skipped only while the feature is off;
 * 10. the same checks as 9 for a password session: an e-mail account, whose seed its wallet password opens
 *    (CONTRIBUTING.md, "Password wallets are equal to PRF wallets"); also skipped while `emailPasswordLogin` is off;
 * 11. the steady payment screen of a scanned invoice of R: while it is prepared the receiver and the amount of the
 *    invoice stand as values with fee and total as grey bars, the progress and no confirm button and, after about
 *    ten seconds, that it takes longer and nothing was sent; after the yes the confirmed total and fee stay without a
 *    grey bar while the signature is on its way, never saying nothing was sent; the end says Payment sent with the
 *    amount and no grey bar, and wallet-api stored the send as published over that amount. The real answers of the
 *    prepared send and of the signature reach the page only after the visitor waited;
 * 12. a payment to the Spark address of an open wallet shows on its desk, balance and payment, with a live event
 *    (switch `walletLiveUpdates`, wallet-api features `liveUpdates`, `portfolioHistory` and `destinationCheck`): the
 *    loads that repeat every 15 seconds or more are held back on that page, so the Lightning timer cannot bring it. The
 *    load of the merged history does not get through there, so the payment shows in the list of the Spark session.
 *    While one of them is off, nothing is held back and the payment shows; the case does not tell which load brought it;
 * 13. the same for a password session, an e-mail account; while `passwordWallet` or `emailPasswordLogin` is off, the case
 *    ends with the proof that the build offers no such account;
 * 14. "Show more" of the Lightning payments, clicked while the list is being read: the button says "Loading…" at once and
 *    the next page shows once that read ended. The wallet holds 21 payments of the faucet, one more than the first page;
 *    the read is a real one whose answer reaches the page only after the click. The desk lists the Lightning payments by
 *    themselves only without the merged history, so the load of that history does not get through on this page;
 * 15. the same for a password session, an e-mail account, as in case 13.
 *
 * Not here, each for its reason (docs/test-architecture.md, the reality declaration of this file):
 * - a DFX payment link paid over Lightning: passkey-open-crypto-pay.spec.ts, once the DFX API of the harness offers it;
 * - a third-party server whose CORS refuses the device's request: the harness runs no third-party server, and Chromium
 *   applies no CORS check to the answer of the browser's stand-in;
 * - real Spark leaves, leaf swaps, the cryptographic check of the device's transfer signature, a real Lightning
 *   network, a real passkey provider, and mainnet: the simulator stands in for all of them.
 */

import type { Browser, Locator, Page, Route } from '@playwright/test';
import jsQR from 'jsqr';
import { expect, isolateFromExternalHosts, test } from './fixtures';
import { btc, BUSINESS_HISTORY_SWITCH, followAppSwitch, historyRegion } from './fixtures/business-history';
import { emailLoginOn, USE_EMAIL } from './fixtures/email-login';
import { followSwitch, followWalletApiFeature } from './fixtures/follow-switch';
import { allowHostedNames, HOSTED, pageApiFetch } from './fixtures/hosted-wallet';
import { expectLightningAddressPage, recordOpenedUris, recordRequestsTo } from './fixtures/lightning-address-page';
import {
  chooseDeskAction,
  expectDesk,
  glassOn,
  installPrfAuthenticator,
  loginWallet,
  registerWallet,
  reloadUntilShown,
  sendAmountStep,
} from './fixtures/passkey-wallet';
import {
  backToDesk,
  clearCamera,
  confirmOffer,
  createSparkInvoice,
  expectReceivePaid,
  expectSparkBalance,
  FAUCET,
  flat,
  keepWalletAwake,
  leaveReceive,
  newSparkWallet,
  openSparkAddress,
  openSparkWallet,
  readSparkOffer,
  receiveFromFaucet,
  recordApiAnswers,
  scan,
  scanEnd,
  scannedOffer,
  showOnCamera,
  sparkBalance,
  sparkBalanceShown,
  sparkValueShown,
  sparkBrowserArgs,
  sparkConfig,
  sparkLookupsOn,
  sparkOrigin,
  sparkPage,
  sparkPayments,
  sparkSendEnd,
  sparkSends,
  sparkSendsSince,
  SPARK_ENV,
  type SparkWalletPage,
} from './fixtures/spark';
import { lnurlEncode, MERCHANT_HOST, mainnetInvoice, standInLnurlServer } from './fixtures/third-party';
import { walletApiAsk, walletApiFeature, walletApiFeatures } from './fixtures/wallet-api';

test.use({ launchOptions: { args: sparkBrowserArgs() } });

// The DEV build is a mainnet build, whose destination check refuses the harness's regtest addresses: a valid
// mainnet address, which nothing here pays.
const MAINNET_ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';

const SIGNATURE = /^\/v1\/wallet\/spark\/send\/[^/]+\/signature$/;
const CONFIRM = /^\/v1\/wallet\/spark\/send\/[^/]+\/confirm$/;
const CONFIRM_BEGIN = /^\/v1\/wallet\/spark\/send\/[^/]+\/confirm\/begin$/;

/** Standard base64 of a base64url text (the virtual authenticator takes credential ids in standard base64). */
const base64 = (url: string): string => {
  const text = url.replace(/-/g, '+').replace(/_/g, '/');
  return text + '='.repeat((4 - (text.length % 4)) % 4);
};

/** The answers of `requests` since `since` whose path matches `path`, by status. */
function statuses(requests: { status: number; path: string }[], since: number, path: RegExp): number[] {
  return requests
    .slice(since)
    .filter((entry) => path.test(entry.path))
    .map((entry) => entry.status);
}

/** Scans `text` from the camera and pays the Lightning offer it leads to (`sats` where the view asks an amount). */
async function payScanned(
  wallet: SparkWalletPage,
  text: string,
  sats?: number,
): Promise<{ offer: Awaited<ReturnType<typeof readSparkOffer>>; end: { outcome: string; text: string } }> {
  await showOnCamera(text);
  await scan(wallet.page);
  const offer = await scannedOffer(wallet.page, sats);
  const end = await confirmOffer(wallet.page);
  return { offer, end };
}

/**
 * Skips the case while wallet-api in DEV has its destination check off: the send page then takes a scanned text as the
 * Bitcoin destination unchanged, so no Lightning payment can start from a scan. Records the position on the case.
 */
async function followDestinationCheck(): Promise<void> {
  const on = (await sparkConfig()).features?.destinationCheck === true;
  test.info().annotations.push({ type: 'switch', description: `wallet-api:destinationCheck=${on ? 'on' : 'off'}` });
  test.skip(!on, `wallet-api in ${SPARK_ENV} has its destination check off: no payment starts from a scan`);
}

/**
 * Skips the case while wallet-api in DEV has its LNURL lookup off: its destination check then refuses a Lightning address
 * and an LNURL-pay. Records the position on the case.
 */
async function followLookups(): Promise<void> {
  const on = await sparkLookupsOn();
  test.info().annotations.push({ type: 'switch', description: `wallet-api:walletLookups.lnurl=${on ? 'on' : 'off'}` });
  test.skip(!on, `wallet-api in ${SPARK_ENV} has its LNURL lookup off: a Lightning address or an LNURL-pay is refused`);
}

/** Skips the case while wallet-api in DEV has `feature` off. Records the position on the case. */
async function followFeature(feature: string): Promise<void> {
  const on = await walletApiFeature(feature, SPARK_ENV);
  test.info().annotations.push({ type: 'switch', description: `wallet-api:${feature}=${on ? 'on' : 'off'}` });
  test.skip(!on, `wallet-api in ${SPARK_ENV} has ${feature} off`);
}

/**
 * Whether the desk lists the payments in wallet-api's merged history (the app switch walletBusinessHistory and
 * wallet-api's feature dfxHistory) and not in a Lightning list of its own. Records both positions on the case.
 */
async function followMergedHistory(): Promise<boolean> {
  const appOn = followAppSwitch(BUSINESS_HISTORY_SWITCH);
  const dfxHistory = await walletApiFeature('dfxHistory', SPARK_ENV);
  test.info().annotations.push({ type: 'switch', description: `wallet-api:dfxHistory=${dfxHistory ? 'on' : 'off'}` });
  return appOn && dfxHistory;
}

test.describe.configure({ mode: 'default' });

test.describe('Lightning of the passkey wallet on the Spark simulator of the DEV pair', () => {
  let browser: Browser;
  let a: SparkWalletPage;
  let r: SparkWalletPage;
  const awake: (() => void)[] = [];
  const extra: { close: () => Promise<void> }[] = [];

  /** An invoice of R over `sats`, created on R's receive page, which stays open until the case leaves it. */
  async function invoiceOfR(sats: number, description: string): Promise<{ invoice: string; receive: Locator }> {
    return createSparkInvoice(r.page, String(sats), 'sats', description);
  }

  test.beforeAll(async ({ browser: shared }) => {
    test.setTimeout(600_000);
    const config = await sparkConfig();
    test.skip(config.families?.spark !== true, `wallet-api in ${SPARK_ENV} has the spark family off`);
    browser = shared;
    a = await newSparkWallet(browser, 'Lightning A');
    await a.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: await sparkOrigin() });
    r = await newSparkWallet(browser, 'Lightning R', true);
    awake.push(keepWalletAwake(a.page), keepWalletAwake(r.page));
  });

  test.afterAll(async () => {
    awake.forEach((stop) => stop());
    for (const wallet of [a, r]) await wallet?.context.close().catch(() => undefined);
    for (const item of extra) await item.close().catch(() => undefined);
  });

  test('1. receive by invoice in sats and in CHF until it shows paid; Lightning balance and history', async () => {
    test.setTimeout(600_000);
    const page = a.page;
    expect(await sparkBalance(page)).toBe(0);

    let secondSats = 1_700;
    if (glassOn()) {
      // The glass design has no invoice form on either network: the two payments arrive at the wallet's Spark address.
      await openSparkAddress(page);
      const networks = page.getByRole('group', { name: 'Network' });
      for (const network of ['Spark', 'Lightning']) {
        const button = networks.getByRole('button', { name: network, exact: true });
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByTestId('passkey-spark-invoice-form')).toHaveCount(0);
        await expect(page.getByRole('button', { name: /invoice/i })).toHaveCount(0);
      }
      await leaveReceive(page);
      await receiveFromFaucet(a, 3000);
      await expectSparkBalance(page, 3000);
      await receiveFromFaucet(a, secondSats);
    } else {
      // In sats: the QR code, the amount, the expiry, Copy puts exactly the invoice on the clipboard. The visitor
      // describes the invoice `faucet`, so the simulator's external payer pays it at the wallet's next sync.
      const sats = await createSparkInvoice(page, '3000', 'sats', FAUCET);
      expect(sats.invoice).toMatch(/^lnbc30000n1/);
      const ready = sats.receive.getByTestId('passkey-spark-receive-ready');
      expect(await ready.locator('svg, canvas, img').count()).toBeGreaterThan(0);
      await expect(sats.receive.getByTestId('passkey-spark-receive-amount')).toHaveText('3000 sats');
      await expect(sats.receive.getByTestId('passkey-spark-receive-expiry')).toHaveText(/^Expires /);
      await sats.receive.getByRole('button', { name: 'Copy invoice' }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(sats.invoice);
      await expectReceivePaid(sats.receive);
      const paid = sats.receive.getByTestId('passkey-spark-receive-paid');
      await expect(paid).toContainText('Payment received');
      await expect(paid.getByTestId('passkey-spark-receive-paid-at')).toHaveText(/^Received /);
      await expect(paid.getByTestId('passkey-spark-receive-amount')).toHaveText('3000 sats');
      await leaveReceive(page);
      await expectSparkBalance(page, 3000);

      // In CHF: wallet-api converts at the price of the price mock and names the rate; the app converts nothing.
      const fiat = await createSparkInvoice(page, '5', 'CHF', FAUCET);
      await expect(fiat.receive.getByTestId('passkey-spark-receive-fiat')).toHaveText('5.00 CHF');
      await expect(fiat.receive.getByTestId('passkey-spark-receive-rate')).toHaveText(/^1 BTC = [0-9.,'’]+ CHF$/);
      secondSats = Number(
        (await fiat.receive.getByTestId('passkey-spark-receive-amount').innerText()).replace(/[^0-9]/g, ''),
      );
      expect(secondSats).toBeGreaterThan(0);
      await expectReceivePaid(fiat.receive);
      await leaveReceive(page);
    }

    // The balance in sats and its value in CHF, as wallet-api holds them.
    await expectSparkBalance(page, 3000 + secondSats);
    await expect(sparkValueShown(page)).toBeVisible({ timeout: 60_000 });
    // The two payments: stored by the sync service, and listed on the desk.
    const stored = await sparkPayments(a.accountId);
    expect(stored.filter((row) => row.direction === 'receive').map((row) => row.amount_sats)).toEqual(
      expect.arrayContaining(['3000', String(secondSats)]),
    );
    if (await followMergedHistory()) {
      // The merged history holds both, in BTC, once the sync service matched them; the desk then has no Lightning list.
      for (const amount of [3000, secondSats]) {
        const row = historyRegion(page)
          .getByRole('button')
          .filter({ hasText: 'Received' })
          .filter({ hasText: `+${btc(amount)} BTC` })
          .filter({ hasNotText: /Pending|Processing|Unconfirmed/ });
        await reloadUntilShown(page, row, 180_000);
      }
      await expect(page.getByTestId('passkey-spark-history')).toHaveCount(0);
      return;
    }
    const history = page.getByTestId('passkey-spark-history');
    await expect(history.getByTestId('passkey-spark-payment')).toHaveCount(2, { timeout: 120_000 });
    const listed = flat(await history.innerText());
    expect(listed).toContain('3000');
    expect(listed).toContain(String(secondSats));
  });

  test('2. send by a scanned QR image: BOLT11, BIP-21 with lightning=, Spark address; a Bitcoin address is on-chain', async () => {
    test.setTimeout(900_000);
    await followDestinationCheck();
    const page = a.page;
    const aStart = await sparkBalance(page);
    const rStart = await sparkBalance(r.page);
    await receiveFromFaucet(a, 20_000);
    const sendsBefore = (await sparkSends(a.accountId)).length;

    // A BOLT11 invoice of R, its amount named by the invoice; R's screen says paid once R's sync claimed it.
    const bolt11 = await invoiceOfR(1_000, 'scan bolt11');
    const b = await payScanned(a, bolt11.invoice.toUpperCase());
    expect(b.offer.amount).toBe(1_000);
    expect(b.end.outcome).toBe('published');
    await expectReceivePaid(bolt11.receive);
    await leaveReceive(r.page);
    await backToDesk(page);

    // BIP-21 with an address and a BOLT11 of R in lightning=: Lightning is paid, the on-chain address is not.
    const bip21 = await invoiceOfR(1_300, 'scan bip21');
    const bip = await payScanned(a, `bitcoin:${MAINNET_ADDRESS}?amount=0.000013&lightning=${bip21.invoice}`);
    expect(bip.offer.amount).toBe(1_300);
    expect(bip.end.outcome).toBe('published');
    await expectReceivePaid(bip21.receive);
    await leaveReceive(r.page);
    await backToDesk(page);

    // The Spark address of R: R's balance grows by exactly the amount, A's falls by the total of the offer. A desk reads
    // its balance with a live event while the Spark session runs, else every 15 seconds, so both first show the two
    // payments above, and only the desk shows it: A leaves the send page before its balance is read.
    const sparkAddress = await openSparkAddress(r.page);
    expect(sparkAddress).toMatch(/^spark1/);
    await leaveReceive(r.page);
    const rBefore = rStart + 1_000 + 1_300;
    const aBefore = aStart + 20_000 - b.offer.total - bip.offer.total;
    await expectSparkBalance(r.page, rBefore);
    await expectSparkBalance(page, aBefore);
    const sp = await payScanned(a, sparkAddress, 1_500);
    expect(sp.offer.amount).toBe(1_500);
    expect(sp.end.outcome).toBe('published');
    await backToDesk(page);
    await expectSparkBalance(r.page, rBefore + 1_500);
    await expectSparkBalance(page, aBefore - sp.offer.total);

    const sends = await sparkSendsSince(a.accountId, sendsBefore);
    expect(sends.map((send) => send.status)).toEqual(Array(3).fill('published'));
    expect(sends.map((send) => send.amount_sat)).toEqual(['1000', '1300', '1500']);

    // A plain Bitcoin address: the on-chain send of the wallet, labelled as not Lightning; the form of the glass design
    // names the Bitcoin address it recognised.
    await showOnCamera(MAINNET_ADDRESS);
    await scan(page);
    if (glassOn()) {
      await expect(sendAmountStep(page).getByTestId('passkey-send-recipient')).toHaveAttribute(
        'aria-label',
        MAINNET_ADDRESS,
        { timeout: 60_000 },
      );
    } else {
      const label = page.getByTestId('passkey-send-on-chain');
      await expect(label).toBeVisible({ timeout: 60_000 });
      expect(flat(await label.innerText())).toBe(
        'Bitcoin (on-chain) This payment goes to the Bitcoin network, not over Lightning.',
      );
    }
    await expect(sendAmountStep(page)).toBeVisible();
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(3);
    await backToDesk(page);
  });

  test('3. the passkey confirms a Lightning send: the right passkey pays, a wrong key is refused and nothing is signed', async () => {
    test.setTimeout(600_000);
    await followDestinationCheck();
    const page = a.page;
    await followFeature('transactionPasskeyConfirmation');
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(a, 10_000);
    const [passkeyA] = await a.device.passkeys();
    const assertions = async (): Promise<number> =>
      (await a.device.passkeys()).reduce((sum, passkey) => sum + passkey.signCount, 0);

    // The right passkey: wallet-api's challenge of the send shown, one assertion in the click, then the signature.
    const right = await invoiceOfR(2_000, 'passkey right');
    let since = a.requests.length;
    const before = await assertions();
    const paid = await payScanned(a, right.invoice);
    expect(paid.end.outcome).toBe('published');
    expect(statuses(a.requests, since, CONFIRM_BEGIN)).toContain(200);
    expect(statuses(a.requests, since, CONFIRM).filter((status) => status < 300)).toHaveLength(1);
    expect(statuses(a.requests, since, SIGNATURE).filter((status) => status < 300)).toHaveLength(1);
    expect((await assertions()) - before).toBe(1);
    await expectReceivePaid(right.receive);
    await leaveReceive(r.page);
    await backToDesk(page);

    // A wrong key: the credential id of a payer with the key of passkey A. wallet-api refuses the assertion; the device
    // signs nothing. The payer is a wallet of its own, used by nothing after this: an authenticator returns no PRF secret
    // when its passkeys are read, so a passkey that is removed and added again opens its wallet no more.
    const payer = await newSparkWallet(browser, 'Lightning wrong key');
    extra.push(payer.context);
    await receiveFromFaucet(payer, 10_000);
    const [payerPasskey] = await payer.device.passkeys();
    await payer.device.clear();
    await payer.device.addPasskey({
      ...payerPasskey,
      credentialId: base64(payerPasskey.credentialId),
      privateKey: passkeyA.privateKey,
    });
    const wrongInvoice = await invoiceOfR(2_100, 'passkey wrong key');
    const sendsBefore = (await sparkSends(payer.accountId)).length;
    const rBefore = (await sparkPayments(r.accountId)).length;
    since = payer.requests.length;
    const wrong = await payScanned(payer, wrongInvoice.invoice);
    expect(wrong.end.outcome).not.toBe('published');
    expect(statuses(payer.requests, since, CONFIRM_BEGIN)).toContain(200);
    expect(statuses(payer.requests, since, CONFIRM).every((status) => status >= 400)).toBe(true);
    expect(statuses(payer.requests, since, CONFIRM)).not.toHaveLength(0);
    expect(statuses(payer.requests, since, SIGNATURE)).toHaveLength(0);
    const [send] = await sparkSendsSince(payer.accountId, sendsBefore);
    expect(send.signed_at).toBeNull();
    expect(send.published_at).toBeNull();
    await payer.page.waitForTimeout(5_000);
    await expect(wrongInvoice.receive.getByTestId('passkey-spark-receive-paid')).toHaveCount(0);
    expect(await sparkPayments(r.accountId)).toHaveLength(rBefore);
    await leaveReceive(r.page);
  });

  test('4. an e-mail account confirms its Lightning send with its wallet password', async () => {
    test.setTimeout(600_000);
    await followDestinationCheck();
    await followFeature('emailPasswordLogin');
    const password = 'correct horse battery';
    const context = await browser.newContext();
    extra.push({ close: () => context.close() });
    const page = await context.newPage();
    await isolateFromExternalHosts(page);
    await allowHostedNames(page);
    await standInLnurlServer(page);
    const requests = recordApiAnswers(page);
    // No authenticator on this device: nothing of the e-mail account asks the browser for a passkey.
    await page.goto(`${await sparkOrigin()}/wallet?lang=en`);
    await page.getByRole('button', { name: 'Use e-mail and password' }).click({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Create a new wallet' }).last().click();
    await page.getByLabel('E-mail address').fill(`spark-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByLabel('Wallet name').fill('Lightning e-mail');
    const registered = page.waitForResponse((response) => response.url().endsWith('/v1/wallet/email/register'));
    await page.getByRole('button', { name: 'Create wallet' }).click();
    const { accountId } = (await (await registered).json()) as { accountId: string };
    await expectDesk(page);
    await expect(sparkBalanceShown(page)).toBeVisible({ timeout: 120_000 });
    await receiveFromFaucet({ page, accountId }, 10_000);

    const invoice = await invoiceOfR(1_000, 'e-mail account');
    const since = requests.length;
    await showOnCamera(invoice.invoice);
    await scan(page);
    const offer = await scannedOffer(page);
    // The confirming click asks the wallet password; the device checks it and signs the challenge bound to the send.
    await page
      .getByTestId(/^passkey-spark-(send|merchant)-confirm$/)
      .getByRole('button', { name: 'Confirm and send', exact: true })
      .click();
    const prompt = page.getByRole('dialog', { name: 'Confirm the payment' });
    await expect(prompt).toBeVisible({ timeout: 30_000 });
    // Behind the prompt the confirmed total stays without a grey bar, the progress names the password step in the words
    // of the password, and no confirm button is shown.
    const payment = page.getByTestId('passkey-spark-send-payment');
    await expect(payment.getByTestId('passkey-spark-payment-total')).toHaveText(`${offer.total} sats`);
    await expect(payment.getByTestId('passkey-spark-unknown')).toHaveCount(0);
    await expect(page.getByTestId('passkey-spark-send-verifying')).toContainText(
      'Enter the password of your wallet to confirm this payment.',
    );
    await expect(page.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    await prompt.getByLabel('Password', { exact: true }).fill(password);
    await prompt.getByRole('button', { name: 'Confirm', exact: true }).click();
    const end = await sparkSendEnd(page);
    expect(end.outcome).toBe('published');
    const done = page.getByTestId('passkey-spark-send-done');
    await expect(done.getByText('Payment sent', { exact: true })).toBeVisible();
    await expect(done.getByTestId('passkey-spark-unknown')).toHaveCount(0);
    // The confirmation of the send is the account's password proof, checked by wallet-api before the device signs.
    expect(statuses(requests, since, CONFIRM).filter((status) => status < 300)).toHaveLength(1);
    expect(statuses(requests, since, SIGNATURE).filter((status) => status < 300)).toHaveLength(1);
    expect(requests.slice(since).some((entry) => /\/v1\/wallet\/authenticate\//.test(entry.path))).toBe(false);
    await expectReceivePaid(invoice.receive);
    await leaveReceive(r.page);
    const [send] = (await sparkSends(accountId)).slice(-1);
    expect(send.status).toBe('published');
    expect(send.amount_sat).toBe('1000');
  });

  test('5. unfinished payments: taken up only with the record of this device, otherwise only declined', async () => {
    test.setTimeout(600_000);
    await followDestinationCheck();
    const page = a.page;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(a, 10_000);

    // Started up to the offer, then the page is loaded again: the hint of the desk leads to the row, which this
    // device takes up with its own record of the payment.
    const takeUp = await invoiceOfR(1_500, 'unfinished take up');
    await showOnCamera(takeUp.invoice);
    await scan(page);
    await scannedOffer(page);
    clearCamera();
    await page.reload();
    const login = page.getByRole('button', { name: /^Log in/ });
    if (await login.isVisible({ timeout: 10_000 }).catch(() => false)) await loginWallet(page);
    const hint = page.getByTestId('passkey-spark-open-hint');
    await expect(hint).toBeVisible({ timeout: 120_000 });
    await hint.getByRole('button', { name: 'Show' }).click();
    const row = page.getByTestId('passkey-spark-open-send');
    await expect(row).toHaveCount(1, { timeout: 60_000 });
    await expect(row).toHaveAttribute('data-resume', 'takeUp');
    await row.getByRole('button', { name: 'Continue this payment' }).click();
    await readSparkOffer(page);
    expect((await confirmOffer(page)).outcome).toBe('published');
    await expectReceivePaid(takeUp.receive);
    await leaveReceive(r.page);
    await backToDesk(page);

    // Started up to the offer again; then every trace of the site leaves this browser profile but the passkey, as on
    // another device. The row is listed, but this device holds no record of it: it can only be declined.
    const decline = await invoiceOfR(1_600, 'unfinished decline only');
    const sendsBefore = (await sparkSends(a.accountId)).length;
    await showOnCamera(decline.invoice);
    await scan(page);
    await scannedOffer(page);
    clearCamera();
    await page.context().clearCookies();
    await page.evaluate(async () => {
      localStorage.clear();
      sessionStorage.clear();
      const names = (await indexedDB.databases()).map((db) => db.name).filter((name): name is string => !!name);
      await Promise.all(
        names.map(
          (name) =>
            new Promise<void>((resolve) => {
              const request = indexedDB.deleteDatabase(name);
              request.onsuccess = request.onerror = request.onblocked = () => resolve();
            }),
        ),
      );
    });
    await openSparkWallet(page);
    await loginWallet(page);
    const unbound = page.getByTestId('passkey-spark-open-hint');
    await expect(unbound).toBeVisible({ timeout: 120_000 });
    await unbound.getByRole('button', { name: 'Show' }).click();
    const declineRow = page.getByTestId('passkey-spark-open-send');
    await expect(declineRow).toHaveCount(1, { timeout: 60_000 });
    await expect(declineRow).toHaveAttribute('data-resume', 'declineOnly');
    await expect(declineRow).toContainText('this device does not hold the code it was started with');
    await expect(declineRow.getByRole('button', { name: 'Continue this payment' })).toHaveCount(0);
    await declineRow.getByRole('button', { name: 'Decline this payment' }).click();
    await expect(page.getByTestId('passkey-spark-open-send')).toHaveCount(0, { timeout: 60_000 });
    const [declined] = await sparkSendsSince(a.accountId, sendsBefore);
    expect(declined.signed_at).toBeNull();
    expect(declined.status).not.toBe('published');
    await expect(decline.receive.getByTestId('passkey-spark-receive-paid')).toHaveCount(0);
    await leaveReceive(r.page);
    await backToDesk(page);
  });

  test('6. refuses an invoice that expired before it was scanned, and creates nothing', async () => {
    test.setTimeout(600_000);
    await followDestinationCheck();
    const page = a.page;
    const sendsBefore = (await sparkSends(a.accountId)).length;

    // An invoice that ran out before it was scanned: no offer, the sentence of an expired invoice.
    const expired = mainnetInvoice({ sats: 1_000, description: 'expired', expirySeconds: 1 });
    await page.waitForTimeout(3_000);
    await showOnCamera(expired);
    await scan(page);
    const expiredEnd = await scanEnd(page);
    expect(expiredEnd.text).toMatch(/expired/i);
    await expect(page.getByTestId(/^passkey-spark-(send|merchant)-confirm$/)).toHaveCount(0);
    await backToDesk(page);
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(0);
  });

  test('7. a third-party LNURL server: Lightning address and LNURL-pay paid with the invoice the device fetched; plain http refused', async () => {
    test.setTimeout(900_000);
    await followDestinationCheck();
    await followLookups();
    const page = a.page;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(a, 10_000);
    const sendsBefore = (await sparkSends(a.accountId)).length;

    // The Lightning address of a third-party server: the device asks it itself and pays exactly its invoice.
    const shopBefore = a.lnurlServer.invoices.filter((entry) => entry.name === 'shop').length;
    const la = await payScanned(a, `shop@${MERCHANT_HOST}`, 1_200);
    expect(la.offer.amount).toBe(1_200);
    expect(la.end.outcome).toBe('published');
    const shop = a.lnurlServer.invoices.filter((entry) => entry.name === 'shop');
    expect(shop).toHaveLength(shopBefore + 1);
    expect(shop[shop.length - 1].sats).toBe(1_200);
    expect(a.lnurlServer.requests.filter((seen) => seen.path === '/.well-known/lnurlp/shop')).not.toHaveLength(0);
    await backToDesk(page);

    // A plain LNURL-pay of the same third-party server.
    const plainBefore = a.lnurlServer.invoices.filter((entry) => entry.name === 'plain').length;
    const lnurl = await payScanned(a, lnurlEncode(`https://${MERCHANT_HOST}/lnurlp/plain`), 2_100);
    expect(lnurl.offer.amount).toBe(2_100);
    expect(lnurl.end.outcome).toBe('published');
    const plain = a.lnurlServer.invoices.filter((entry) => entry.name === 'plain');
    expect(plain).toHaveLength(plainBefore + 1);
    expect(plain[plain.length - 1].sats).toBe(2_100);
    await backToDesk(page);

    const sends = await sparkSendsSince(a.accountId, sendsBefore);
    expect(sends.map((send) => [send.status, send.amount_sat])).toEqual([
      ['published', '1200'],
      ['published', '2100'],
    ]);

    // An LNURL-pay over plain http: the wallet does not pay such a server, and the browser never asks it.
    const asked = a.lnurlServer.requests.length;
    await showOnCamera(lnurlEncode(`http://${MERCHANT_HOST}/lnurlp/plain`));
    await scan(page);
    const host = await scanEnd(page);
    expect(host.text).toContain('leads to a server the wallet does not pay');
    expect(a.lnurlServer.requests.slice(asked)).toHaveLength(0);
    await backToDesk(page);
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(2);
  });

  test('8. a DFX payment link without a payment, scanned from the camera: refused while openCryptoPay is off, nothing to pay while it is on; nothing signed', async () => {
    test.setTimeout(600_000);
    await followDestinationCheck();
    const openCryptoPayOn = followWalletApiFeature((await sparkConfig()).features ?? {}, 'openCryptoPay');
    const page = a.page;
    const sendsBefore = (await sparkSends(a.accountId)).length;
    const since = a.requests.length;

    // The OpenCryptoPay code of a payment link of the DFX API in DEV, as a merchant's sticker shows it.
    const link = lnurlEncode(`https://${HOSTED[SPARK_ENV].apiHost}/v1/lnurlp/pl_e2e_spark_link`);
    await showOnCamera(`https://${HOSTED[SPARK_ENV].appHost}/pl?lightning=${link}`);
    await scan(page);
    const end = await scanEnd(page, 180_000);
    const checks = statuses(a.requests, since, /^\/v1\/wallet\/destination$/);
    const payments = statuses(a.requests, since, /^\/v1\/wallet\/open-crypto-pay\//);
    if (!openCryptoPayOn) {
      // wallet-api's destination check refuses the code (400 DestinationUnsupported) and the send page says so; the
      // payment is not asked for.
      expect(checks).toEqual([400]);
      expect(end.view).toBe('alert');
      expect(payments).toHaveLength(0);
    } else {
      // The DFX API knows no payment of this link, and the page says so.
      expect(checks).toEqual([200]);
      expect(end.view).toBe('passkey-ocp-failed');
      expect(payments).not.toHaveLength(0);
    }
    // The page asks for no Lightning lookup of its own in either position.
    expect(statuses(a.requests, since, /^\/v1\/wallet\/lnurl\/lookups/)).toHaveLength(0);
    await expect(page.getByTestId(/^passkey-spark-(send|merchant)-confirm$/)).toHaveCount(0);
    await backToDesk(page);
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(0);
  });

  test("9. the wallet's own Lightning address on Receive: its QR code is the https payment link of its LNURL, Copy hands over the address", async () => {
    test.setTimeout(300_000);
    await followFeature('lightningAddress');
    // A PRF session (the passkey wallet A).
    await expectOwnLightningAddressQr(a.page);
  });

  test('10. the same Lightning address QR and Copy for a password session (an e-mail account)', async () => {
    test.setTimeout(600_000);
    await followFeature('lightningAddress');
    await followFeature('emailPasswordLogin');
    const password = 'correct horse battery';
    const context = await browser.newContext();
    extra.push({ close: () => context.close() });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: await sparkOrigin() });
    const page = await context.newPage();
    await isolateFromExternalHosts(page);
    await allowHostedNames(page);
    // An e-mail account keeps its seed under its wallet password; no authenticator on this device.
    await page.goto(`${await sparkOrigin()}/wallet?lang=en`);
    await page.getByRole('button', { name: 'Use e-mail and password' }).click({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Create a new wallet' }).last().click();
    await page
      .getByLabel('E-mail address')
      .fill(`spark-ln-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByLabel('Wallet name').fill('Lightning address e-mail');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expectDesk(page);
    await expect(sparkBalanceShown(page)).toBeVisible({ timeout: 120_000 });
    await expectOwnLightningAddressQr(page);
  });

  test('11. the steady payment screen: the facts known in each stage up to Payment sent, the progress and no confirm button while it waits', async () => {
    test.setTimeout(600_000);
    await followDestinationCheck();
    const page = a.page;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(a, 10_000);
    const invoice = await invoiceOfR(1_200, 'steady screen');
    const sendsBefore = (await sparkSends(a.accountId)).length;
    const since = a.requests.length;
    const payment = page.getByTestId('passkey-spark-send-payment');

    // Preparing: wallet-api's real answer to the prepared send reaches the page only once the visitor has waited.
    const prepare = await holdAnswer(page, 'POST', /^\/v1\/wallet\/spark\/send$/);
    await showOnCamera(invoice.invoice);
    await scan(page);
    // The scanned invoice opens its entry step; Continue starts the prepared send, as in scannedOffer.
    const entry = page.getByTestId('passkey-spark-send-entry');
    await expect(entry).toBeVisible({ timeout: 90_000 });
    await entry.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect.poll(prepare.reached, { timeout: 90_000 }).toBe(true);
    await expect(page.getByTestId('passkey-spark-send-preparing')).toContainText('Preparing the payment…');
    await expect(payment.locator('dt').first()).toHaveText('To');
    await expect(payment.getByText(invoice.invoice, { exact: true })).toBeVisible();
    await expect(payment.getByText('1200 sats', { exact: true })).toBeVisible();
    // The fee and the total are not known yet: grey bars, never a figure, and nothing to confirm.
    for (const label of ['Network fee', 'Total']) {
      const fact = payment.locator('div', { has: page.locator(`dt:text-is("${label}")`) }).last();
      await expect(fact.getByTestId('passkey-spark-unknown')).toBeVisible();
    }
    await expect(page.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText(
      'This is taking longer than usual. Nothing has been sent.',
      { timeout: 30_000 },
    );
    await prepare.release();

    // The confirm step: the amount of the invoice, now with fee and total.
    const offer = await readSparkOffer(page);
    expect(offer.amount).toBe(1_200);
    expect(offer.total).toBe(offer.amount + offer.fee);

    // After the yes: the confirmed figures stay while the signature's real answer is on its way, and the progress never
    // says that nothing was sent.
    const signature = await holdAnswer(page, 'POST', SIGNATURE);
    await page
      .getByTestId(/^passkey-spark-(send|merchant)-confirm$/)
      .getByRole('button', { name: 'Confirm and send', exact: true })
      .click();
    await expect.poll(signature.reached, { timeout: 120_000 }).toBe(true);
    await expect(page.getByTestId('passkey-spark-send-sending')).toContainText('Sending…');
    await expect(payment.getByTestId('passkey-spark-payment-total')).toHaveText(`${offer.total} sats`);
    await expect(payment.getByText(`${offer.fee} sats`, { exact: true })).toBeVisible();
    await expect(payment.getByTestId('passkey-spark-unknown')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.', {
      timeout: 30_000,
    });
    await signature.release();

    // The end: Payment sent for the published send, with its amount and no grey bar.
    const end = await sparkSendEnd(page);
    expect(end.outcome).toBe('published');
    const done = page.getByTestId('passkey-spark-send-done');
    await expect(done.getByText('Payment sent', { exact: true })).toBeVisible();
    await expect(done.getByText(`${offer.amount} sats`, { exact: true }).first()).toBeVisible();
    await expect(done.getByTestId('passkey-spark-unknown')).toHaveCount(0);
    expect(statuses(a.requests, since, SIGNATURE).filter((status) => status < 300)).toHaveLength(1);
    await expectReceivePaid(invoice.receive);
    await leaveReceive(r.page);
    await backToDesk(page);
    const sends = await sparkSendsSince(a.accountId, sendsBefore);
    expect(sends.map((send) => [send.status, send.amount_sat])).toEqual([['published', '1200']]);
  });

  test('12. a received payment shows on the open desk with a live event, without the 15 s timer', async () => {
    test.setTimeout(900_000);
    await showsReceivedPayment(openPrfAccount);
  });

  test('13. the same live payment for a password session (an e-mail account)', async () => {
    test.setTimeout(900_000);
    await showsReceivedPayment(openEmailAccount);
  });

  test('14. Show more of the Lightning payments, clicked while the list is being read, loads the next page', async () => {
    test.setTimeout(900_000);
    await keepsShowMoreClick(openPrfAccount);
  });

  test('15. the same Show more click for a password session (an e-mail account)', async () => {
    test.setTimeout(900_000);
    await keepsShowMoreClick(openEmailAccount);
  });

  /** Opens a new wallet with a PRF session on `page`. */
  async function openPrfAccount(page: Page): Promise<boolean> {
    await installPrfAuthenticator(page);
    await openSparkWallet(page);
    await registerWallet(page, 'Lightning live');
    return true;
  }

  /** Opens a new wallet of an e-mail account on `page`; false where it proved that the build offers no such account. */
  async function openEmailAccount(page: Page): Promise<boolean> {
    if (!(await emailLoginOn(page, SPARK_ENV))) return false;
    const password = 'correct horse battery';
    await page.goto(`${await sparkOrigin()}/wallet?lang=en`);
    await page.getByRole('button', { name: USE_EMAIL }).click({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page
      .getByLabel('E-mail address')
      .fill(`spark-live-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByLabel('Wallet name').fill('Lightning live e-mail');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expectDesk(page);
    return true;
  }

  /** The balance of the desk (sparkBalanceShown) once it is `sats`: the row of the asset Bitcoin, or the Lightning card. */
  function balanceOf(page: Page, sats: number): Locator {
    return page
      .locator('[data-testid="passkey-asset-row"][data-asset="BTC"]')
      .getByTestId('passkey-asset-value')
      .filter({ hasText: `${btc(sats)} BTC` })
      .or(page.getByTestId('passkey-spark-sats').filter({ hasText: `${sats} sats` }))
      .first();
  }

  /**
   * From now on the load of the merged history does not get through on `page`. While that history shows, it lists the
   * Lightning payments itself; without it the desk shows the list of the Spark session.
   */
  async function abortMergedHistory(page: Page): Promise<void> {
    await page.route(
      (url) => url.pathname === '/v1/wallet/history',
      (route) => route.abort(),
    );
  }

  /**
   * Prepares `page`, before it opens the wallet, so that its loads that repeat every 15 seconds or more (the Lightning
   * timer, the safety poll of the live updates) do nothing once the returned function was called.
   */
  async function holdableTimers(page: Page): Promise<() => Promise<void>> {
    await page.addInitScript(() => {
      const scope = window as Window & { holdTimers?: boolean };
      const start = window.setInterval.bind(window) as (handler: () => void, delay?: number) => number;
      window.setInterval = ((handler: (...args: unknown[]) => void, delay = 0, ...args: unknown[]) =>
        start(() => {
          if (delay < 15_000 || !scope.holdTimers) handler(...args);
        }, delay)) as typeof window.setInterval;
    });
    return () =>
      page.evaluate(() => {
        (window as Window & { holdTimers?: boolean }).holdTimers = true;
      });
  }

  /**
   * A click on "Show more" while the desk reads its Lightning payments is kept: the button says "Loading…" at once, and
   * the next page is asked for and shows once the read ended. `openAccount` as in showsReceivedPayment.
   */
  async function keepsShowMoreClick(openAccount: (page: Page) => Promise<boolean>): Promise<void> {
    // The look without glass, which has the form of the faucet's invoices.
    const { context, page } = await sparkPage(browser, true);
    extra.push(context);
    await abortMergedHistory(page);
    const holdTimers = await holdableTimers(page);
    // The reads of the next page, counted when they start.
    let nextPages = 0;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/v1/wallet/spark/payments' && url.searchParams.get('offset') === '20') nextPages += 1;
    });
    if (!(await openAccount(page))) return;
    await expect(sparkBalanceShown(page)).toBeVisible({ timeout: 120_000 });
    // One payment more than the first page of 20. The faucet pays every open invoice at the wallet's next sync.
    for (let count = 0; count < 21; count += 1) {
      await createSparkInvoice(page, '100', 'sats', FAUCET);
      await leaveReceive(page);
    }
    // Without a live event the row of the asset Bitcoin follows a reload only.
    await reloadUntilShown(page, balanceOf(page, 2_100), 300_000);
    const list = page.getByTestId('passkey-spark-history');
    const payments = list.getByTestId('passkey-spark-payment');
    const more = list.getByTestId('passkey-spark-history-more');
    await expect(payments).toHaveCount(20, { timeout: 60_000 });
    await expect(more).toHaveText('Show more');

    // The next read of the list, by the timer or a live event: its answer reaches the page once the visitor clicked.
    const read = await holdAnswer(page, 'GET', /^\/v1\/wallet\/spark\/payments$/);
    await expect.poll(read.reached, { timeout: 60_000, intervals: [100] }).toBe(true);
    // No tick of the timer overtakes the read that is held back.
    await holdTimers();
    await more.click();
    await expect(more).toHaveText('Loading…');
    await expect(more).toBeDisabled();
    await expect(payments).toHaveCount(20);
    // The click waits for the read: a page asked for now would mean that the list was not being read any more.
    expect(nextPages).toBe(0);
    await read.release();
    await expect(payments).toHaveCount(21, { timeout: 30_000 });
    expect(nextPages).toBe(1);
    // A refresh that reads exactly these 21 payments offers "Show more" again, so only the loading must have ended.
    await expect(more.filter({ hasText: 'Loading…' })).toHaveCount(0);
  }

  /**
   * A payment to the wallet `openAccount` opens on a page of its own shows on its desk, balance and payment. wallet-api
   * sends no event for its Spark tables: the portfolio, which holds the Lightning balance, sends it. While
   * `walletLiveUpdates` and wallet-api's `liveUpdates`, `portfolioHistory` and `destinationCheck` are on, only a live
   * event can bring the payment. The case checks it in the list of the Spark session, which only a read of that session
   * fills, never the portfolio or the merged history. While one of them is off, nothing is held back and the payment
   * shows, after Reload data where the desk needs it; the case does not tell which load brought it. Without the first or
   * the second the page never asks for the event stream, and without the second wallet-api refuses it. Without the
   * destination check no wallet pays from a scan, so the simulator's faucet pays an invoice of the wallet.
   * `openAccount` answers false where it proved that the build offers no such account: the case ends there.
   */
  async function showsReceivedPayment(openAccount: (page: Page) => Promise<boolean>): Promise<void> {
    const features = await walletApiFeatures(SPARK_ENV);
    const appLive = followSwitch('walletLiveUpdates');
    const apiLive = followWalletApiFeature(features, 'liveUpdates');
    const portfolio = followWalletApiFeature(features, 'portfolioHistory');
    const scans = followWalletApiFeature(features, 'destinationCheck');
    const live = appLive && apiLive && portfolio && scans;

    // The form of the faucet's invoice is in the look without glass only.
    const { context, page, requests } = await sparkPage(browser, !scans);
    extra.push(context);
    // The requests, not only their answers: an event stream that failed or is still open counts too.
    const streamRequests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/v1/wallet/events') streamRequests.push(request.url());
    });
    const holdTimers = await holdableTimers(page);
    if (!(await openAccount(page))) return;
    await expect(sparkBalanceShown(page)).toBeVisible({ timeout: 120_000 });
    const sparkList = page.getByTestId('passkey-spark-history');
    if (scans) {
      if ((await sparkBalance(a.page)) < 10_000) await receiveFromFaucet(a, 10_000);
      const address = await openSparkAddress(page);
      await leaveReceive(page);
      await expectSparkBalance(page, 0);
      if (live) {
        // The list of the Spark session, still empty; the reload takes a merged history that shows already away.
        await abortMergedHistory(page);
        await reloadUntilShown(page, sparkList.getByTestId('passkey-spark-history-empty'));
        await holdTimers();
      }
      const since = requests.length;
      expect((await payScanned(a, address, 1_500)).end.outcome).toBe('published');
      await backToDesk(a.page);
      // Without a live event an empty wallet of the glass design stays on its welcome view, and the row of the asset
      // Bitcoin on its amount, until the data is reloaded.
      if (!live) await reloadUntilShown(page, balanceOf(page, 1_500), 180_000);
      await expectSparkBalance(page, 1_500);
      if (live) {
        // With the timers held, only the refresh of a live event reads this list again.
        await expect(sparkList.getByTestId('passkey-spark-payment')).toHaveCount(1, { timeout: 60_000 });
        await expect(sparkList.getByTestId('passkey-spark-payment')).toContainText('1500 sats');
        // A Spark session that starts again reads by itself, so the open one must have read it.
        expect(statuses(requests, since, /^\/v1\/wallet\/spark\/session$/)).toEqual([]);
        return;
      }
    } else {
      const { receive } = await createSparkInvoice(page, '1500', 'sats', FAUCET);
      await expectReceivePaid(receive);
      await leaveReceive(page);
      await reloadUntilShown(page, balanceOf(page, 1_500), 180_000);
    }

    // Without a live event the desk lists the payment too, in the merged history after Reload data.
    const merged = await followMergedHistory();
    const payment = merged
      ? historyRegion(page)
          .getByRole('button')
          .filter({ hasText: 'Received' })
          .filter({ hasText: `+${btc(1_500)} BTC` })
      : sparkList.getByTestId('passkey-spark-payment');
    if (merged) await reloadUntilShown(page, payment, 180_000);
    await expect(payment).toHaveCount(1, { timeout: 180_000 });
    if (!(appLive && apiLive)) expect(streamRequests).toEqual([]);
    if (!apiLive) {
      const refused = await walletApiAsk('GET', '/v1/wallet/events', SPARK_ENV);
      expect(refused).toEqual({ status: 403, code: 'WalletFeatureDisabled' });
    }
  }
});

/**
 * Holds the real answer of the first `method` request to the API path `path`: the request reaches the real API
 * unchanged (route.fetch with pageApiFetch), only its answer reaches the page once the case releases it, so the case sees the stage that
 * waits for it (the same intervention as fixtures/wallet-buy.ts). `reached` says whether the request was sent.
 */
async function holdAnswer(
  page: Page,
  method: string,
  path: RegExp,
): Promise<{ reached: () => boolean; release: () => Promise<void> }> {
  let open!: () => void;
  const released = new Promise<void>((resolve) => (open = resolve));
  let taken = false;
  let fulfilled: Promise<void> = Promise.resolve();
  const matcher = (url: URL) => path.test(url.pathname);
  const handler = async (route: Route) => {
    if (taken || route.request().method() !== method) return route.fallback();
    taken = true;
    fulfilled = (async () => {
      // This process does not resolve the hosted API names: pageApiFetch sends the request where tls-edge would.
      const response = await route.fetch(pageApiFetch(route.request()));
      await released;
      await route.fulfill({ response });
    })();
    await fulfilled;
  };
  await page.route(matcher, handler);
  return {
    reached: () => taken,
    release: async () => {
      open();
      await fulfilled;
      await page.unroute(matcher, handler);
    },
  };
}

/**
 * Receive -> Lightning of the wallet on `page`: its own Lightning address shows, its QR code decodes to the DEV build's
 * `/pl?lightning=` link with the LNURL of the address's well-known URL, and Copy hands over the plain address.
 */
async function expectOwnLightningAddressQr(page: Page): Promise<void> {
  // wallet-api answers the address once its registration ended; the Receive page reads it each time it opens. The
  // harness builds have Expert mode's switch on (test.json) and these pages keep it, so Receive -> Lightning is the
  // network page, whose deposit view shows the address card, or the note that it is being set up or not available.
  const card = page.getByTestId('passkey-receive-card');
  const unavailable = page.getByTestId('passkey-deposit-unavailable');
  const failed = page.getByTestId('passkey-deposit-error');
  let state = 'unread';
  const until = Date.now() + 180_000;
  while (Date.now() < until) {
    // Receive, then the network Lightning of the choice (as depositAddress of fixtures/expert-mode.ts does); the
    // Lightning page of the network choice is LightningDeposit, not the Spark page of the session's receive that
    // openSparkReceive opens where wallet-api offers the network Spark.
    await chooseDeskAction(page, 'Receive');
    const choice = page.getByRole('group', { name: 'Network' });
    await expect(choice).toBeVisible({ timeout: 120_000 });
    const lightning = choice.getByRole('button', { name: 'Lightning', exact: true });
    await lightning.click();
    await expect(lightning).toHaveAttribute('aria-pressed', 'true');
    // On Mainnet the glass design names the chosen network by its button alone.
    const named = page.getByTestId('passkey-deposit-network');
    if (glassOn()) await expect(named).toHaveCount(0);
    else await expect(named).toHaveText('Lightning');
    await expect(card.or(unavailable).or(failed)).toBeVisible({ timeout: 30_000 });
    if (await card.isVisible()) {
      state = 'registered';
      break;
    }
    // The notes of passkey-lightning-address.tsx (LIGHTNING_ADDRESS_PENDING, LIGHTNING_ADDRESS_FAILED).
    const text = (await failed.isVisible()) ? undefined : ((await unavailable.textContent()) ?? '');
    if (text === undefined) state = 'read-failed';
    else if (text.includes('Your Lightning address is being set up.')) state = 'pending';
    else if (text.includes('Your Lightning address is not available right now.')) state = 'failed';
    else state = 'off';
    if (state !== 'pending') break;
    await leaveReceive(page);
    await page.waitForTimeout(10_000);
  }
  test.info().annotations.push({ type: 'lightning-address', description: state });
  // The harness registers under the DEV build's own domain (compose.yml, wallet-sync-dev), so the address shows.
  expect(state, 'the Lightning address of this wallet is registered and accepted by the DEV build').toBe('registered');

  const address = (await card.getByTestId('passkey-receive-address').getAttribute('aria-label')) ?? '';
  const [name, domain] = address.split('@');
  expect(name).toMatch(/^[0-9a-f]{16}$/);
  expect(domain).toBe('dev.dfx.swiss');

  // The QR code: the DEV build's own payment page with the LNURL of the address's well-known URL, not the address.
  const qr = new URL((await renderedQr(card)) ?? '');
  expect(qr.origin).toBe(`https://${HOSTED[SPARK_ENV].appHost}`);
  expect(qr.pathname).toBe('/pl');
  expect([...qr.searchParams.keys()]).toEqual(['lightning']);
  const lnurl = qr.searchParams.get('lightning') ?? '';
  expect(lnurl).toMatch(/^LNURL1[0-9A-Z]+$/);
  expect(lnurl).toBe(lnurlEncode(`https://${domain}/.well-known/lnurlp/${name}`));

  // Copy still hands over the plain address.
  await page.getByRole('region', { name: 'Receive' }).getByRole('button', { name: 'Copy', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  await leaveReceive(page);

  // A phone camera opens the QR code: the DEV build's /pl shows this address with Open in a Lightning wallet, and asks
  // the address domain nothing (pl-lightning-address.spec.ts holds the other cases of that page).
  const camera = await page.context().newPage();
  try {
    await isolateFromExternalHosts(camera);
    await allowHostedNames(camera);
    await recordOpenedUris(camera);
    const domainRequests = recordRequestsTo(camera, domain);
    await camera.goto(qr.toString());
    await expectLightningAddressPage(camera, address, lnurl, { copy: false });
    expect(domainRequests).toEqual([]);
  } finally {
    await camera.close();
  }
}

/**
 * The text of the QR code `card` renders: react-qr-code draws each dark module as `M x y …` in a view box of one unit
 * per module; the modules are painted with a quiet zone into an RGBA image, which jsQR reads.
 */
async function renderedQr(card: Locator): Promise<string | undefined> {
  const { size, dark } = await card
    .locator('svg')
    .first()
    .evaluate((svg) => {
      const paths = svg.querySelectorAll('path');
      return {
        size: Number(svg.getAttribute('viewBox')?.split(' ')[2]),
        dark: paths[paths.length - 1]?.getAttribute('d') ?? '',
      };
    });
  const scale = 6;
  const quiet = 4;
  const side = (size + 2 * quiet) * scale;
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  for (const match of dark.matchAll(/M (\d+) (\d+)/g)) {
    const [x, y] = [Number(match[1]), Number(match[2])];
    for (let dy = 0; dy < scale; dy++) {
      for (let dx = 0; dx < scale; dx++) {
        const offset = (((y + quiet) * scale + dy) * side + (x + quiet) * scale + dx) * 4;
        pixels.fill(0, offset, offset + 3);
      }
    }
  }
  return jsQR(pixels, side, side)?.data;
}
