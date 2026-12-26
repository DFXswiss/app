/**
 * Lightning and Spark of the passkey wallet, run on the DEV pair of the harness, whose sync service runs wallet-api's
 * Spark simulator (`wallet-sync-dev`, compose.yml, the test-only entrypoint `sync-hermetic` of wallet-api's build target
 * `e2e`; e2e-stack/README.md, "Spark in DEV"): the DEV build of the app on http://localhost:3003, front-api-dev,
 * wallet-api in DEV with its own database and its sync service. Nothing leaves the sandbox network; the simulator's
 * money is play money in its own ledger.
 *
 * The DEV pair is the pair of the simulator (SPARK_ENV, fixtures/spark.ts), not a position: the DEV build carries the
 * switch set of the run. Spark is on exactly when wallet-api's config has the spark family on with the network Spark or
 * Lightning: the app has no switch of its own for it. Every case reads wallet-api in DEV first, records each position on
 * itself (`wallet-api:<name>=on|off`, scripts/switch-report.mjs) and follows it; no case skips:
 * - without the Spark session (followSparkSession) the case proves its off position (expectSparkSessionOff: no
 *   Lightning row on the desk, Send's manual recipient takes a Bitcoin address only, no request to the Spark routes);
 * - the cases that scan a code to pay follow wallet-api's destination check (`features.destinationCheck`): while it is
 *   off the send page asks nothing and refuses a scanned Lightning invoice as no Bitcoin recipient, which the case
 *   proves;
 * - the cases of a Lightning address or an LNURL-pay follow its LNURL lookup (`walletLookupsLnurl`, the switch
 *   `walletLookups.lnurl`): while it is off its destination check refuses such a code and nothing is asked of the
 *   third-party server; the payment link case runs in both positions of the lookup;
 * - the passkey confirmation follows `transactionPasskeyConfirmation`: while it is off the payment is published without
 *   any confirmation route;
 * - the e-mail account follows the app's `passwordWallet` and wallet-api's `emailPasswordLogin` (emailLoginOn): while
 *   one is off the login form offers no e-mail account;
 * - the own Lightning address follows `lightningAddress`: while it is off the app asks wallet-api for no Lightning
 *   address (lightningOffered of passkey-desk.tsx) and Receive shows none.
 *
 * Owns no route: everything happens on /wallet, which auth.spec.ts claims (registry/auth-account.ts).
 *
 * Two wallets, A and R, two devices with two accounts; case 3 adds a third for its wrong key. The cases, each from the
 * screen a visitor sees, with the visitor's action, checked on the screen and then in what arrived (the receiver's screen, the third-party server,
 * wallet-api's rows):
 * 1. receive by a Lightning invoice in sats and one in CHF, which the simulator's faucet pays (the visitor describes
 *    them `faucet`), until the screen says paid by itself; the Lightning balance in sats and CHF and the history;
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
 * 8. a DFX payment link (OpenCryptoPay) scanned from the camera: what the harness answers today. While the lookup is
 *    off, wallet-api's destination check refuses it and nothing is looked up or created; while it is on, the lookup ends
 *    without an offer, because the DFX API of the harness issues no Lightning invoice for a payment link, and nothing is
 *    signed;
 * 9. the wallet's own Lightning address on Receive (wallet-api feature `lightningAddress`): its QR code decodes to the
 *    DEV build's `https://<app host>/pl?lightning=` link with the LNURL of `https://<domain>/.well-known/lnurlp/<name>`,
 *    and Copy hands over the plain address; that link, opened as a phone camera opens it, shows the address on /pl with
 *    Open in a Lightning wallet and asks the address domain nothing. The harness registers the address under the DEV
 *    build's own domain `dev.dfx.swiss` (compose.yml, wallet-sync-dev); while the feature is off, the refusal and
 *    no address;
 * 10. the same checks as 9 for a password session: an e-mail account, whose seed its wallet password opens
 *    (CONTRIBUTING.md, "Password wallets are equal to PRF wallets"); while the e-mail account is off, its off position.
 *
 * Not here, each for its reason (docs/test-architecture.md, the reality declaration of this file):
 * - a DFX payment link paid over Lightning: the DFX API of the harness issues no Lightning invoice for a payment link
 *   (it needs a change of the private DFX API for its local environment);
 * - a third-party server whose CORS refuses the device's request: the harness runs no third-party server, and Chromium
 *   applies no CORS check to the answer of the browser's stand-in;
 * - real Spark leaves, leaf swaps, the cryptographic check of the device's transfer signature, a real Lightning
 *   network, a real passkey provider, and mainnet: the simulator stands in for all of them.
 */

import type { Browser, Locator, Page } from '@playwright/test';
import jsQR from 'jsqr';
import { expect, isolateFromExternalHosts, test } from './fixtures';
import { btc, BUSINESS_HISTORY_SWITCH, followAppSwitch, historyRegion } from './fixtures/business-history';
import { allowHostedNames, HOSTED } from './fixtures/hosted-wallet';
import { expectLightningAddressPage, recordOpenedUris, recordRequestsTo } from './fixtures/lightning-address-page';
import { expectDesk, loginWallet, reloadUntilShown } from './fixtures/passkey-wallet';
import {
  backToDesk,
  clearCamera,
  confirmOffer,
  createSparkInvoice,
  expectReceivePaid,
  expectSparkBalance,
  expectSparkSessionOff,
  followSparkSession,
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
  sparkBrowserArgs,
  sparkConfig,
  sparkLookupsOn,
  sparkOrigin,
  sparkPayments,
  sparkSendEnd,
  sparkSends,
  sparkSendsSince,
  sparkSessionOffered,
  SPARK_ENV,
  type SparkWalletPage,
} from './fixtures/spark';
import { lnurlEncode, MERCHANT_HOST, mainnetInvoice, standInLnurlServer } from './fixtures/third-party';
import { walletApiFeature } from './fixtures/wallet-api';
import { emailLoginOn } from './fixtures/email-login';
import { SWITCH_ANNOTATION } from './fixtures/feature-switches';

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
 * Follows wallet-api's destination check in DEV for the running case (`features.destinationCheck`, recorded as
 * `wallet-api:destinationCheck=on|off`) and returns its position. While it is off the case proves the off position with
 * expectScanTakenAsBitcoin and ends.
 */
async function followDestinationCheck(): Promise<boolean> {
  const on = (await sparkConfig()).features?.destinationCheck === true;
  test
    .info()
    .annotations.push({ type: SWITCH_ANNOTATION, description: `wallet-api:destinationCheck=${on ? 'on' : 'off'}` });
  return on;
}

/**
 * The off position of the destination check on `wallet`: without it the send page asks wallet-api nothing and its
 * recipient field takes Bitcoin recipients only (recipientReason as the camera's check, passkey-transfer.tsx; CONTRIBUTING.md,
 * the destination check of the send page). A scanned Lightning invoice is refused as no Bitcoin recipient: the page shows
 * the reason (passkey-send-recipient-invalid), asks no destination check, opens no Lightning payment and prepares no
 * Spark send.
 */
async function expectScanTakenAsBitcoin(wallet: SparkWalletPage): Promise<void> {
  const { page } = wallet;
  const sendsBefore = (await sparkSends(wallet.accountId)).length;
  const since = wallet.requests.length;
  await showOnCamera(mainnetInvoice({ sats: 1_000, description: 'no destination check' }));
  await scan(page);
  // The camera read the code and the field's check refused it: only then do the absences below say something.
  await expect(page.getByTestId('passkey-send-recipient-invalid')).toBeVisible({ timeout: 60_000 });
  expect(statuses(wallet.requests, since, /^\/v1\/wallet\/destination$/)).toEqual([]);
  await expect(page.getByTestId(/^passkey-spark-(send|merchant)-confirm$/)).toHaveCount(0);
  await expect(page.getByTestId('passkey-spark-send-entry')).toHaveCount(0);
  await backToDesk(page);
  expect(await sparkSendsSince(wallet.accountId, sendsBefore)).toHaveLength(0);
}

/**
 * Follows wallet-api's LNURL lookup in DEV for the running case (its switch `walletLookups.lnurl`, recorded as
 * `wallet-api:walletLookupsLnurl=on|off`) and returns its position.
 */
async function followLookups(): Promise<boolean> {
  const on = await sparkLookupsOn();
  test
    .info()
    .annotations.push({ type: SWITCH_ANNOTATION, description: `wallet-api:walletLookupsLnurl=${on ? 'on' : 'off'}` });
  return on;
}

/** Follows the wallet-api feature `feature` in DEV (walletApiFeature records `wallet-api:<feature>=on|off`). */
async function followFeature(feature: string): Promise<boolean> {
  return walletApiFeature(feature, SPARK_ENV);
}

/**
 * Whether the desk lists the payments in wallet-api's merged history (the app switch walletBusinessHistory and
 * wallet-api's feature dfxHistory) and not in a Lightning list of its own. Records both positions on the case.
 */
async function followMergedHistory(): Promise<boolean> {
  const appOn = followAppSwitch(BUSINESS_HISTORY_SWITCH);
  const dfxHistory = await walletApiFeature('dfxHistory', SPARK_ENV);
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
    browser = shared;
    // Without the Spark session only A is made, without a Lightning row: each case proves the off position on it.
    const session = await sparkSessionOffered();
    a = await newSparkWallet(browser, 'Lightning A', session);
    await a.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: await sparkOrigin() });
    awake.push(keepWalletAwake(a.page));
    if (!session) return;
    r = await newSparkWallet(browser, 'Lightning R');
    awake.push(keepWalletAwake(r.page));
  });

  /**
   * Follows the Spark session for the running case (followSparkSession, recorded) and, while it is off, proves its off
   * position on A (expectSparkSessionOff). Returns true while the case runs its Lightning steps.
   */
  async function sparkSessionOn(): Promise<boolean> {
    if (await followSparkSession()) return true;
    await expectSparkSessionOff(a);
    return false;
  }

  test.afterAll(async () => {
    awake.forEach((stop) => stop());
    for (const wallet of [a, r]) await wallet?.context.close().catch(() => undefined);
    for (const item of extra) await item.close().catch(() => undefined);
  });

  test('1. receive by invoice in sats and in CHF until it shows paid; Lightning balance and history', async () => {
    test.setTimeout(600_000);
    if (!(await sparkSessionOn())) return;
    const page = a.page;
    expect(await sparkBalance(page)).toBe(0);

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
    const fiatSats = Number(
      (await fiat.receive.getByTestId('passkey-spark-receive-amount').innerText()).replace(/[^0-9]/g, ''),
    );
    expect(fiatSats).toBeGreaterThan(0);
    await expectReceivePaid(fiat.receive);
    await leaveReceive(page);

    // The balance in sats and its value in CHF, as wallet-api holds them.
    await expectSparkBalance(page, 3000 + fiatSats);
    await expect(page.getByTestId('passkey-spark-fiat')).toHaveText(/^CHF [0-9.,'’]+$/, { timeout: 60_000 });
    // The two payments: stored by the sync service, and listed on the desk.
    const stored = await sparkPayments(a.accountId);
    expect(stored.filter((row) => row.direction === 'receive').map((row) => row.amount_sats)).toEqual(
      expect.arrayContaining(['3000', String(fiatSats)]),
    );
    if (await followMergedHistory()) {
      // The merged history holds both, in BTC, once the sync service matched them; the desk then has no Lightning list.
      for (const amount of [3000, fiatSats]) {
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
    expect(listed).toContain(String(fiatSats));
  });

  test('2. send by a scanned QR image: BOLT11, BIP-21 with lightning=, Spark address; a Bitcoin address is on-chain', async () => {
    test.setTimeout(900_000);
    if (!(await sparkSessionOn())) return;
    if (!(await followDestinationCheck())) return expectScanTakenAsBitcoin(a);
    const page = a.page;
    const aStart = await sparkBalance(page);
    const rStart = await sparkBalance(r.page);
    await receiveFromFaucet(page, 20_000);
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
    // its balance only every few seconds, so both first show the two payments above, and only the desk shows it: A leaves
    // the send page before its balance is read.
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

    // A plain Bitcoin address: the on-chain send of the wallet, labelled as not Lightning.
    await showOnCamera(MAINNET_ADDRESS);
    await scan(page);
    const label = page.getByTestId('passkey-send-on-chain');
    await expect(label).toBeVisible({ timeout: 60_000 });
    expect(flat(await label.innerText())).toBe(
      'Bitcoin (on-chain) This payment goes to the Bitcoin network, not over Lightning.',
    );
    await expect(page.getByTestId('passkey-send-amount')).toBeVisible();
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(3);
    await backToDesk(page);
  });

  test('3. the passkey confirms a Lightning send: the right passkey pays, a wrong key is refused and nothing is signed', async () => {
    test.setTimeout(600_000);
    if (!(await sparkSessionOn())) return;
    if (!(await followDestinationCheck())) return expectScanTakenAsBitcoin(a);
    const page = a.page;
    const confirmation = await followFeature('transactionPasskeyConfirmation');
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(page, 10_000);
    const [passkeyA] = await a.device.passkeys();
    const assertions = async (): Promise<number> =>
      (await a.device.passkeys()).reduce((sum, passkey) => sum + passkey.signCount, 0);

    if (!confirmation) {
      // Off: nothing is asked and no confirmation route is called (CONTRIBUTING.md, the passkey confirmation of a
      // Lightning payment); the payment is signed and published.
      const unconfirmed = await invoiceOfR(2_000, 'passkey off');
      const since = a.requests.length;
      const before = await assertions();
      const paid = await payScanned(a, unconfirmed.invoice);
      expect(paid.end.outcome).toBe('published');
      expect(statuses(a.requests, since, CONFIRM_BEGIN)).toEqual([]);
      expect(statuses(a.requests, since, CONFIRM)).toEqual([]);
      expect(statuses(a.requests, since, SIGNATURE).filter((status) => status < 300)).toHaveLength(1);
      expect((await assertions()) - before).toBe(0);
      await expectReceivePaid(unconfirmed.receive);
      await leaveReceive(r.page);
      await backToDesk(page);
      return;
    }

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
    await receiveFromFaucet(payer.page, 10_000);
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
    if (!(await sparkSessionOn())) return;
    if (!(await followDestinationCheck())) return expectScanTakenAsBitcoin(a);
    const password = 'correct horse battery';
    const context = await browser.newContext();
    extra.push({ close: () => context.close() });
    const page = await context.newPage();
    await isolateFromExternalHosts(page);
    // The e-mail account follows the app's passwordWallet and wallet-api's emailPasswordLogin (both recorded); while
    // one is off, emailLoginOn proves that the DEV build's login form offers no e-mail account, and the case ends.
    if (!(await emailLoginOn(page, SPARK_ENV))) return;
    await allowHostedNames(page);
    await standInLnurlServer(page);
    const requests = recordApiAnswers(page);
    // No authenticator on this device: nothing of the e-mail account asks the browser for a passkey.
    await page.goto(`${await sparkOrigin()}/wallet?lang=en`);
    await page.getByRole('button', { name: 'Use e-mail and password' }).click({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel('E-mail address').fill(`spark-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByLabel('Wallet name').fill('Lightning e-mail');
    const registered = page.waitForResponse((response) => response.url().endsWith('/v1/wallet/email/register'));
    await page.getByRole('button', { name: 'Create wallet' }).click();
    const { accountId } = (await (await registered).json()) as { accountId: string };
    await expectDesk(page);
    await expect(page.getByTestId('passkey-spark-sats').first()).toBeVisible({ timeout: 120_000 });
    await receiveFromFaucet(page, 10_000);

    const invoice = await invoiceOfR(1_000, 'e-mail account');
    const since = requests.length;
    await showOnCamera(invoice.invoice);
    await scan(page);
    await scannedOffer(page);
    // The confirming click asks the wallet password; the device checks it and signs the challenge bound to the send.
    await page
      .getByTestId(/^passkey-spark-(send|merchant)-confirm$/)
      .getByRole('button', { name: 'Confirm and send', exact: true })
      .click();
    const prompt = page.getByRole('dialog', { name: 'Confirm the payment' });
    await expect(prompt).toBeVisible({ timeout: 30_000 });
    await prompt.getByLabel('Password', { exact: true }).fill(password);
    await prompt.getByRole('button', { name: 'Confirm', exact: true }).click();
    const end = await sparkSendEnd(page);
    expect(end.outcome).toBe('published');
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
    if (!(await sparkSessionOn())) return;
    if (!(await followDestinationCheck())) return expectScanTakenAsBitcoin(a);
    const page = a.page;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(page, 10_000);

    // Started up to the offer, then the page is loaded again: the hint of the desk leads to the row, which this
    // device takes up with its own record of the payment.
    const takeUp = await invoiceOfR(1_500, 'unfinished take up');
    await showOnCamera(takeUp.invoice);
    await scan(page);
    await scannedOffer(page);
    clearCamera();
    await page.reload();
    const login = page.getByRole('button', { name: 'Log in', exact: true });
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
    if (!(await sparkSessionOn())) return;
    if (!(await followDestinationCheck())) return expectScanTakenAsBitcoin(a);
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
    if (!(await sparkSessionOn())) return;
    if (!(await followDestinationCheck())) return expectScanTakenAsBitcoin(a);
    const page = a.page;
    if (!(await followLookups())) {
      // Off: wallet-api's destination check refuses a Lightning address (400 DestinationUnsupported), the send page says
      // so, and nothing is asked of the third-party server or prepared.
      const sendsBefore = (await sparkSends(a.accountId)).length;
      const since = a.requests.length;
      const asked = a.lnurlServer.requests.length;
      await showOnCamera(`shop@${MERCHANT_HOST}`);
      await scan(page);
      const end = await scanEnd(page, 180_000);
      expect(statuses(a.requests, since, /^\/v1\/wallet\/destination$/)).toEqual([400]);
      expect(end.view).toBe('alert');
      expect(a.lnurlServer.requests.slice(asked)).toHaveLength(0);
      await expect(page.getByTestId(/^passkey-spark-(send|merchant)-confirm$/)).toHaveCount(0);
      await backToDesk(page);
      expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(0);
      return;
    }
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(page, 10_000);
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

  test('8. a DFX payment link scanned from the camera: refused while the lookup is off, no offer while it is on; nothing signed', async () => {
    test.setTimeout(600_000);
    if (!(await sparkSessionOn())) return;
    if (!(await followDestinationCheck())) return expectScanTakenAsBitcoin(a);
    const lookupsOn = await followLookups();
    const page = a.page;
    const sendsBefore = (await sparkSends(a.accountId)).length;
    const since = a.requests.length;

    // The OpenCryptoPay code of a payment link of the DFX API in DEV, as a merchant's sticker shows it.
    const link = lnurlEncode(`https://${HOSTED[SPARK_ENV].apiHost}/v1/lnurlp/pl_e2e_spark_link`);
    await showOnCamera(`https://${HOSTED[SPARK_ENV].appHost}/pl?lightning=${link}`);
    await scan(page);
    const end = await scanEnd(page, 180_000);
    const checks = statuses(a.requests, since, /^\/v1\/wallet\/destination$/);
    const lookups = statuses(a.requests, since, /^\/v1\/wallet\/lnurl\/lookups/);
    if (!lookupsOn) {
      // wallet-api's destination check refuses the code (400 DestinationUnsupported) and the send page says so; no
      // lookup is asked for.
      expect(checks).toEqual([400]);
      expect(end.view).toBe('alert');
      expect(lookups).toHaveLength(0);
    } else {
      // The lookup of the link ends without an offer: no Lightning invoice of the payment link.
      expect(checks).toEqual([200]);
      expect(end.view).toMatch(/^passkey-spark-lookup-(failed|error)$/);
    }
    await expect(page.getByTestId(/^passkey-spark-(send|merchant)-confirm$/)).toHaveCount(0);
    await backToDesk(page);
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(0);
  });

  test("9. the wallet's own Lightning address on Receive: its QR code is the https payment link of its LNURL, Copy hands over the address", async () => {
    test.setTimeout(300_000);
    if (!(await sparkSessionOn())) return;
    // A PRF session (the passkey wallet A).
    if (!(await lightningAddressOffered())) return expectNoOwnLightningAddress(a.page, a.requests);
    await expectOwnLightningAddressQr(a.page);
  });

  test('10. the same Lightning address QR and Copy for a password session (an e-mail account)', async () => {
    test.setTimeout(600_000);
    if (!(await sparkSessionOn())) return;
    const offered = await lightningAddressOffered();
    const password = 'correct horse battery';
    const context = await browser.newContext();
    extra.push({ close: () => context.close() });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: await sparkOrigin() });
    const page = await context.newPage();
    await isolateFromExternalHosts(page);
    // The e-mail account follows the app's passwordWallet and wallet-api's emailPasswordLogin (emailLoginOn, recorded);
    // while one is off, its off position is proved and the case ends.
    if (!(await emailLoginOn(page, SPARK_ENV))) return;
    await allowHostedNames(page);
    const requests = recordApiAnswers(page);
    // An e-mail account keeps its seed under its wallet password; no authenticator on this device.
    await page.goto(`${await sparkOrigin()}/wallet?lang=en`);
    await page.getByRole('button', { name: 'Use e-mail and password' }).click({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page
      .getByLabel('E-mail address')
      .fill(`spark-ln-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByLabel('Wallet name').fill('Lightning address e-mail');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expectDesk(page);
    await expect(page.getByTestId('passkey-spark-sats').first()).toBeVisible({ timeout: 120_000 });
    if (!offered) return expectNoOwnLightningAddress(page, requests);
    await expectOwnLightningAddressQr(page);
  });
});

/**
 * Whether the app offers the wallet's own Lightning address (lightningOffered of passkey-desk.tsx): wallet-api's feature
 * `lightningAddress` (recorded by walletApiFeature) and its network Lightning (recorded by followSparkSession).
 */
async function lightningAddressOffered(): Promise<boolean> {
  const feature = await followFeature('lightningAddress');
  return feature && (await sparkConfig()).networks?.Lightning === true;
}

/**
 * The off position of the own Lightning address on `page`. The app asks for the address and shows it only on the page
 * of the network Lightning (LightningDeposit in deposit('lightning') of passkey-network-receive.tsx), and Receive opens
 * on the network choice, so the proof is made on that page:
 * - where wallet-api offers the network Lightning (recorded by followSparkSession), Receive -> Lightning shows its off
 *   view once the page names the network Lightning: the note that Lightning is not available (no address source), or,
 *   where wallet-api does not offer the network Spark, the Spark session's invoice without an address card; no address
 *   card shows and the page asks wallet-api for no Lightning address (GET /v1/wallet/spark/lightning-address);
 * - where it does not offer the network Lightning, Receive offers no Lightning in its choice and asks for no address.
 */
async function expectNoOwnLightningAddress(page: Page, requests: SparkWalletPage['requests']): Promise<void> {
  const { networks } = await sparkConfig();
  const since = requests.length;
  await page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Receive', exact: true }).click();
  const choice = page.getByRole('group', { name: 'Network' });
  const shown = page.getByTestId('passkey-deposit-network');
  const card = page.getByTestId('passkey-receive-card');
  // The choice, or the one network's page where wallet-api offers exactly one (soleNetwork): Receive has rendered.
  await expect(choice.or(shown).first()).toBeVisible({ timeout: 120_000 });
  if (networks?.Lightning !== true) {
    await expect(choice.getByRole('button', { name: 'Lightning', exact: true })).toHaveCount(0);
    await expect(shown).not.toHaveText('Lightning');
  } else {
    if (await choice.isVisible()) await choice.getByRole('button', { name: 'Lightning', exact: true }).click();
    await expect(shown).toHaveText('Lightning');
    if (networks.Spark === true) {
      // No address source: the deposit view says that Lightning is not available.
      await expect(page.getByTestId('passkey-deposit-unavailable')).toBeVisible({ timeout: 30_000 });
    } else {
      // The Spark session's invoice belongs to this page; beside it no address view.
      const invoice = page.getByTestId('passkey-network-lightning-invoice');
      await expect(invoice).toBeVisible({ timeout: 30_000 });
      await expect(invoice.getByTestId('passkey-deposit-unavailable')).toHaveCount(0);
      await expect(invoice.getByTestId('passkey-deposit-loading')).toHaveCount(0);
    }
  }
  await expect(card).toHaveCount(0);
  await expect(page.locator('[data-testid="passkey-receive-address"][aria-label*="@"]')).toHaveCount(0);
  expect(statuses(requests, since, /^\/v1\/wallet\/spark\/lightning-address$/)).toEqual([]);
  await backToDesk(page);
}

/**
 * Receive -> Lightning of the wallet on `page`: its own Lightning address shows, its QR code decodes to the DEV build's
 * `/pl?lightning=` link with the LNURL of the address's well-known URL, and Copy hands over the plain address.
 */
async function expectOwnLightningAddressQr(page: Page): Promise<void> {
  // wallet-api answers the address once its registration ended; the Receive page reads it each time it opens. Receive
  // offers the networks of the account's mode, Mainnet here, as the standard choice of every network wallet-api offers
  // (passkey-wallet-networks-dev.spec.ts), so Receive -> Lightning is the network page, whose deposit view shows the
  // address card, or the note that it is being set up or not available.
  const card = page.getByTestId('passkey-receive-card');
  const unavailable = page.getByTestId('passkey-deposit-unavailable');
  const failed = page.getByTestId('passkey-deposit-error');
  let state = 'unread';
  const until = Date.now() + 180_000;
  while (Date.now() < until) {
    // Receive, then the network Lightning of the choice (as depositAddress of fixtures/expert-mode.ts does); the
    // Lightning page of the network choice is LightningDeposit, not the Spark page of the session's receive that
    // openSparkReceive opens where wallet-api offers the network Spark.
    await page
      .getByRole('navigation', { name: 'Actions' })
      .getByRole('button', { name: 'Receive', exact: true })
      .click();
    const choice = page.getByRole('group', { name: 'Network' });
    await expect(choice).toBeVisible({ timeout: 120_000 });
    await choice.getByRole('button', { name: 'Lightning', exact: true }).click();
    await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Lightning');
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
