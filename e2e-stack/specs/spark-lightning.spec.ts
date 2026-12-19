/**
 * Lightning and Spark of the passkey wallet, run against the local Spark network of the harness (compose.spark.yml,
 * spark/README.md): the loc build on http://localhost:3001, front-api, wallet-api with its sync service, the Breez SDK
 * of the sync service, three local Spark operators, the local Spark service provider (SSP) with its Lightning node,
 * and Alice, a second Lightning node with a channel to the SSP's node. Nothing leaves the sandbox network; every key is
 * a play-money regtest key.
 *
 * Runs only in the project `spark` (playwright.config.ts), which exists only in a run with E2E_SPARK=1; the project
 * `chromium` ignores this file. Spark is on exactly when wallet-api's config has the spark family on: the app has no
 * switch of its own for it, and scripts/spark.sh stops the run before any case when wallet-api does not offer it.
 *
 * Owns no route: everything happens on /wallet, which auth.spec.ts claims (registry/auth-account.ts).
 *
 * The cases, each from the screen a visitor sees, with the visitor's action, checked on the screen and then in what
 * arrived (Alice's node, the third-party server, wallet-api's rows):
 * 1. receive by a Lightning invoice in sats and one in CHF, until the screen says paid by itself; the Lightning
 *    balance in sats and CHF and the Lightning history;
 * 2. send by a QR code rendered as an image and played as the camera: a BOLT11 invoice, a Lightning address and a plain
 *    LNURL-pay of a local third-party LNURL server (the device fetches their invoice itself), BIP-21 with `lightning=`,
 *    a Spark address of a second wallet; a plain Bitcoin address is labelled on-chain;
 * 3. the passkey confirmation of a Lightning send (wallet-api feature `transactionPasskeyConfirmation`, the DFX
 *    TransactionConfirmer of the session): the right passkey pays; a wrong key is refused and nothing is signed;
 * 4. an e-mail account confirms its Lightning send with its wallet password (no passkey on the device);
 * 5. unfinished payments: taken up only with the record this device holds; without it the row can only be declined;
 * 6. the refusals: an expired invoice, an LNURL of a host the wallet does not pay, a payment link of the local DFX API
 *    without Lightning, and a third-party server whose answer the browser's CORS check refuses.
 *
 * Not here (spark/README.md, "What does not run in CI"): a payment link of the local DFX API paid over Lightning (the
 * local DFX API issues no Lightning invoice), Lightning between two wallets of the same SSP, a real passkey provider,
 * and mainnet.
 */

import type { Browser } from '@playwright/test';
import { createPaymentLink, createUser, expect, isolateFromExternalHosts, queryRows, test } from './fixtures';
import {
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  openWallet,
  registerWallet,
} from './fixtures/passkey-wallet';
import { receiverAddress } from './fixtures/regtest';
import {
  aliceInvoice,
  alicePay,
  aliceReceivedSats,
  backToDesk,
  clearCamera,
  confirmOffer,
  createSparkInvoice,
  expectSparkBalance,
  flat,
  keepWalletAwake,
  leaveReceive,
  lnurlEncode,
  newSparkWallet,
  openSparkAddress,
  readSparkOffer,
  receiveFromAlice,
  recordApiAnswers,
  scan,
  scanEnd,
  scannedOffer,
  settleSparkLeaves,
  showOnCamera,
  sparkBalance,
  sparkBrowserArgs,
  sparkPayments,
  sparkSends,
  sparkSendsSince,
  type SparkWalletPage,
} from './fixtures/spark';
import { allowLnurlServers, merchantInvoices, NO_CORS_HOST, thirdPartyAnswer } from './fixtures/third-party';
import { walletApiFeature } from './fixtures/wallet-api';

test.use({ launchOptions: { args: sparkBrowserArgs() } });

const ORIGIN = 'http://localhost:3001';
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
  await settleSparkLeaves(wallet.accountId);
  await showOnCamera(text);
  await scan(wallet.page);
  const offer = await scannedOffer(wallet.page, sats);
  const end = await confirmOffer(wallet.page);
  return { offer, end };
}

test.describe.configure({ mode: 'default' });

test.describe('Lightning of the passkey wallet on the local Spark network', () => {
  let browser: Browser;
  let a: SparkWalletPage;
  let r: SparkWalletPage;
  const awake: (() => void)[] = [];
  const extra: { close: () => Promise<void> }[] = [];

  test.beforeAll(async ({ browser: shared }) => {
    test.setTimeout(600_000);
    browser = shared;
    a = await newSparkWallet(browser, 'Lightning A');
    await a.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
    r = await newSparkWallet(browser, 'Lightning R');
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

    // In sats: the QR code, the amount, the expiry, Copy puts exactly the invoice on the clipboard.
    const sats = await createSparkInvoice(page, '3000');
    expect(sats.invoice).toMatch(/^lnbcrt30u1/);
    const ready = sats.receive.getByTestId('passkey-spark-receive-ready');
    expect(await ready.locator('svg, canvas, img').count()).toBeGreaterThan(0);
    await expect(sats.receive.getByTestId('passkey-spark-receive-amount')).toHaveText('3000 sats');
    await expect(sats.receive.getByTestId('passkey-spark-receive-expiry')).toHaveText(/^Expires /);
    await sats.receive.getByRole('button', { name: 'Copy invoice' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(sats.invoice);
    await alicePay(sats.invoice);
    const paid = sats.receive.getByTestId('passkey-spark-receive-paid');
    await expect(paid).toBeVisible({ timeout: 180_000 });
    await expect(paid).toContainText('Payment received');
    await expect(paid.getByTestId('passkey-spark-receive-paid-at')).toHaveText(/^Received /);
    await expect(paid.getByTestId('passkey-spark-receive-amount')).toHaveText('3000 sats');
    await leaveReceive(page);
    await expectSparkBalance(page, 3000);

    // In CHF: wallet-api converts at the price of the price mock and names the rate; the app converts nothing.
    const fiat = await createSparkInvoice(page, '5', 'CHF');
    await expect(fiat.receive.getByTestId('passkey-spark-receive-fiat')).toHaveText('5 CHF');
    await expect(fiat.receive.getByTestId('passkey-spark-receive-rate')).toHaveText(/^1 BTC = [0-9.,'’]+ CHF$/);
    const fiatSats = Number(
      (await fiat.receive.getByTestId('passkey-spark-receive-amount').innerText()).replace(/[^0-9]/g, ''),
    );
    expect(fiatSats).toBeGreaterThan(0);
    await alicePay(fiat.invoice);
    await expect(fiat.receive.getByTestId('passkey-spark-receive-paid')).toBeVisible({ timeout: 180_000 });
    await leaveReceive(page);

    // The balance in sats and its value in CHF, as wallet-api holds them.
    await expectSparkBalance(page, 3000 + fiatSats);
    await expect(page.getByTestId('passkey-spark-fiat')).toHaveText(/^CHF [0-9.,'’]+$/, { timeout: 60_000 });
    // The two payments: stored by the sync service, and listed in the Lightning history of the desk.
    const stored = await sparkPayments(a.accountId);
    expect(stored.filter((row) => row.direction === 'receive').map((row) => row.amount_sats)).toEqual(
      expect.arrayContaining(['3000', String(fiatSats)]),
    );
    const history = page.getByTestId('passkey-spark-history');
    await expect(history.getByTestId('passkey-spark-payment')).toHaveCount(2, { timeout: 120_000 });
    const listed = flat(await history.innerText());
    expect(listed).toContain('3000');
    expect(listed).toContain(String(fiatSats));
  });

  test('2. send by a scanned QR image: BOLT11, Lightning address, plain LNURL-pay, BIP-21, Spark address; on-chain', async () => {
    test.setTimeout(900_000);
    const page = a.page;
    await receiveFromAlice(page, 60_000);
    const sendsBefore = (await sparkSends(a.accountId)).length;

    // BOLT11 of Alice, its amount named by the invoice.
    const bolt11 = await aliceInvoice(1_000, 'scan bolt11');
    const b = await payScanned(a, bolt11.toUpperCase());
    expect(b.offer.amount).toBe(1_000);
    expect(b.end.outcome).toBe('published');
    await expect.poll(() => aliceReceivedSats(bolt11), { timeout: 60_000 }).toBe(1_000);
    await backToDesk(page);

    // The Lightning address of Alice's merchant, a third-party server: the device asks it itself (CORS allows it).
    const shopBefore = (await merchantInvoices('shop')).length;
    const la = await payScanned(a, 'shop@merchant.e2e.test', 1_200);
    expect(la.offer.amount).toBe(1_200);
    expect(la.end.outcome).toBe('published');
    const shop = await merchantInvoices('shop');
    expect(shop).toHaveLength(shopBefore + 1);
    await expect.poll(() => aliceReceivedSats(shop[shop.length - 1]), { timeout: 60_000 }).toBe(1_200);
    expect(a.thirdParty.filter((seen) => seen.host === 'merchant.e2e.test' && seen.status === 200)).not.toHaveLength(0);
    await backToDesk(page);

    // A plain LNURL-pay of the same third-party server.
    const plainBefore = (await merchantInvoices('plain')).length;
    const lnurl = await payScanned(a, lnurlEncode('https://merchant.e2e.test/lnurlp/plain'), 2_100);
    expect(lnurl.offer.amount).toBe(2_100);
    expect(lnurl.end.outcome).toBe('published');
    const plain = await merchantInvoices('plain');
    expect(plain).toHaveLength(plainBefore + 1);
    await expect.poll(() => aliceReceivedSats(plain[plain.length - 1]), { timeout: 60_000 }).toBe(2_100);
    await backToDesk(page);

    // BIP-21 with an address and a BOLT11 in lightning=: Lightning is paid, the on-chain address is not.
    const onchain = await receiverAddress();
    const bip21Invoice = await aliceInvoice(1_300, 'scan bip21');
    const bip = await payScanned(a, `bitcoin:${onchain}?amount=0.000013&lightning=${bip21Invoice}`);
    expect(bip.offer.amount).toBe(1_300);
    expect(bip.end.outcome).toBe('published');
    await expect.poll(() => aliceReceivedSats(bip21Invoice), { timeout: 60_000 }).toBe(1_300);
    await backToDesk(page);

    // The Spark address of the second wallet R: R's balance grows by exactly the amount, without a fee.
    const sparkAddress = await openSparkAddress(r.page);
    expect(sparkAddress).toMatch(/^sparkrt1/);
    await leaveReceive(r.page);
    const rBefore = await sparkBalance(r.page);
    const aBefore = await sparkBalance(page);
    const sp = await payScanned(a, sparkAddress, 1_500);
    expect(sp.offer.amount).toBe(1_500);
    expect(sp.end.outcome).toBe('published');
    await expectSparkBalance(r.page, rBefore + 1_500);
    await expectSparkBalance(page, aBefore - sp.offer.total);
    await backToDesk(page);

    const sends = await sparkSendsSince(a.accountId, sendsBefore);
    expect(sends.map((send) => send.status)).toEqual(Array(5).fill('published'));

    // A plain Bitcoin address: the on-chain send of the wallet, labelled as not Lightning.
    await showOnCamera(await receiverAddress());
    await scan(page);
    const label = page.getByTestId('passkey-send-on-chain');
    await expect(label).toBeVisible({ timeout: 60_000 });
    expect(flat(await label.innerText())).toBe(
      'Bitcoin (on-chain) This payment goes to the Bitcoin network, not over Lightning.',
    );
    await expect(page.getByTestId('passkey-send-amount')).toBeVisible();
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(5);
    await backToDesk(page);
  });

  test('3. the passkey confirms a Lightning send: the right passkey pays, a wrong key is refused and nothing is signed', async () => {
    test.setTimeout(600_000);
    const page = a.page;
    expect(await walletApiFeature('transactionPasskeyConfirmation')).toBe(true);
    const [passkeyA] = await a.device.passkeys();
    const assertions = async (): Promise<number> =>
      (await a.device.passkeys()).reduce((sum, passkey) => sum + passkey.signCount, 0);

    // The right passkey: wallet-api's challenge of the send shown, one assertion in the click, then the signature.
    const rightInvoice = await aliceInvoice(2_000, 'passkey right');
    let since = a.requests.length;
    let before = await assertions();
    const right = await payScanned(a, rightInvoice);
    expect(right.end.outcome).toBe('published');
    expect(statuses(a.requests, since, CONFIRM_BEGIN)).toContain(200);
    expect(statuses(a.requests, since, CONFIRM).filter((status) => status < 300)).toHaveLength(1);
    expect(statuses(a.requests, since, SIGNATURE).filter((status) => status < 300)).toHaveLength(1);
    expect((await assertions()) - before).toBe(1);
    await expect.poll(() => aliceReceivedSats(rightInvoice), { timeout: 60_000 }).toBe(2_000);
    await backToDesk(page);

    // A wrong key: credential A's id with another key. wallet-api refuses the assertion; the device signs nothing.
    const other = await browser.newContext();
    extra.push({ close: () => other.close() });
    const otherPage = await other.newPage();
    const otherDevice = await installPrfAuthenticator(otherPage);
    await openWallet(otherPage);
    await registerWallet(otherPage, 'Lightning B');
    const [passkeyB] = await otherDevice.passkeys();
    await a.device.clear();
    await a.device.addPasskey({
      ...passkeyA,
      credentialId: base64(passkeyA.credentialId),
      privateKey: passkeyB.privateKey,
    });
    try {
      const wrongInvoice = await aliceInvoice(2_100, 'passkey wrong key');
      const sendsBefore = (await sparkSends(a.accountId)).length;
      since = a.requests.length;
      before = await assertions();
      const wrong = await payScanned(a, wrongInvoice);
      expect(wrong.end.outcome).not.toBe('published');
      expect(statuses(a.requests, since, CONFIRM_BEGIN)).toContain(200);
      expect(statuses(a.requests, since, CONFIRM).every((status) => status >= 400)).toBe(true);
      expect(statuses(a.requests, since, CONFIRM)).not.toHaveLength(0);
      expect(statuses(a.requests, since, SIGNATURE)).toHaveLength(0);
      const [send] = await sparkSendsSince(a.accountId, sendsBefore);
      expect(send.signed_at).toBeNull();
      expect(send.published_at).toBeNull();
      await page.waitForTimeout(5_000);
      expect(await aliceReceivedSats(wrongInvoice)).toBe(0);
      await backToDesk(page);
    } finally {
      await a.device.clear();
      await a.device.addPasskey({ ...passkeyA, credentialId: base64(passkeyA.credentialId) });
    }
  });

  test('4. an e-mail account confirms its Lightning send with its wallet password', async () => {
    test.setTimeout(600_000);
    expect(await walletApiFeature('emailPasswordLogin')).toBe(true);
    const context = await browser.newContext();
    extra.push({ close: () => context.close() });
    const page = await context.newPage();
    await isolateFromExternalHosts(page);
    await allowLnurlServers(page);
    const requests = recordApiAnswers(page);
    // No authenticator on this device: nothing of the e-mail account asks the browser for a passkey.
    await page.goto(`${ORIGIN}/wallet?lang=en`);
    await page.getByRole('button', { name: 'Use e-mail and password' }).click({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel('E-mail address').fill(`spark-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await page.getByLabel('Confirm password').fill('correct horse battery');
    await page.getByLabel('Wallet name').fill('Lightning e-mail');
    const registered = page.waitForResponse((response) => response.url().endsWith('/v1/wallet/email/register'));
    await page.getByRole('button', { name: 'Create wallet' }).click();
    const { accountId } = (await (await registered).json()) as { accountId: string };
    await expectDesk(page);
    await expect(page.getByTestId('passkey-spark-sats').first()).toBeVisible({ timeout: 120_000 });
    await receiveFromAlice(page, 10_000);

    const invoice = await aliceInvoice(1_000, 'e-mail account');
    const since = requests.length;
    await showOnCamera(invoice);
    await scan(page);
    await scannedOffer(page);
    const end = await confirmOffer(page);
    expect(end.outcome).toBe('published');
    // The confirmation of the send is the account's password proof, checked by wallet-api before the device signs.
    expect(statuses(requests, since, CONFIRM).filter((status) => status < 300)).toHaveLength(1);
    expect(statuses(requests, since, SIGNATURE).filter((status) => status < 300)).toHaveLength(1);
    expect(requests.slice(since).some((entry) => /\/v1\/wallet\/authenticate\//.test(entry.path))).toBe(false);
    await expect.poll(() => aliceReceivedSats(invoice), { timeout: 60_000 }).toBe(1_000);
    const [send] = (await sparkSends(accountId)).slice(-1);
    expect(send.status).toBe('published');
  });

  test('5. unfinished payments: taken up only with the record of this device, otherwise only declined', async () => {
    test.setTimeout(600_000);
    const page = a.page;

    // Started up to the offer, then the page is loaded again: the hint of the desk leads to the row, which this
    // device takes up with its own record of the payment.
    const takeUpInvoice = await aliceInvoice(1_500, 'unfinished take up');
    await settleSparkLeaves(a.accountId);
    await showOnCamera(takeUpInvoice);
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
    await expect.poll(() => aliceReceivedSats(takeUpInvoice), { timeout: 60_000 }).toBe(1_500);
    await backToDesk(page);

    // Started up to the offer again; then every trace of the site leaves this browser profile but the passkey, as on
    // another device. The row is listed, but this device holds no record of it: it can only be declined.
    const declineInvoice = await aliceInvoice(1_600, 'unfinished decline only');
    await settleSparkLeaves(a.accountId);
    const sendsBefore = (await sparkSends(a.accountId)).length;
    await showOnCamera(declineInvoice);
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
    await openWallet(page);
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
    expect(await aliceReceivedSats(declineInvoice)).toBe(0);
    await backToDesk(page);
  });

  test('6. refusals: expired invoice, host not allowed, payment link without Lightning, device fetch without CORS', async () => {
    test.setTimeout(600_000);
    const page = a.page;
    const sendsBefore = (await sparkSends(a.accountId)).length;

    // An invoice that ran out before it was scanned: no offer, the sentence of an expired invoice.
    const expired = await aliceInvoice(1_000, 'expired', 1);
    await page.waitForTimeout(3_000);
    await showOnCamera(expired);
    await scan(page);
    const expiredEnd = await scanEnd(page);
    expect(expiredEnd.text).toMatch(/expired/i);
    await expect(page.getByTestId(/^passkey-spark-(send|merchant)-confirm$/)).toHaveCount(0);
    await backToDesk(page);

    // An LNURL-pay over plain http of a host that is no listed DFX API: the wallet does not pay that server, and the
    // browser never asks it.
    const asked = a.thirdParty.length;
    await showOnCamera(lnurlEncode('http://merchant.e2e.test/lnurlp/plain'));
    await scan(page);
    const host = await scanEnd(page);
    expect(host.text).toContain('leads to a server the wallet does not pay');
    expect(a.thirdParty.slice(asked)).toHaveLength(0);
    await backToDesk(page);

    // A payment link of the local DFX API that offers Ethereum only: no Lightning to pay.
    const merchant = await createUser({
      tag: 'spark-nolightning',
      language: 'EN',
      kycLevel: 30,
      completePersonalData: true,
    });
    const link = await createPaymentLink(merchant.jwt, { tag: 'spark-nolightning', amount: 10, label: 'e2e-spark' });
    await queryRows(`UPDATE payment_link SET config = $1 WHERE id = $2`, [
      JSON.stringify({ blockchains: ['Ethereum'] }),
      link.paymentLinkId,
    ]);
    await showOnCamera(
      `http://frontend.e2e.test/pl?lightning=${lnurlEncode(`http://localhost:3000/v1/lnurlp/${link.uniqueId}`)}`,
    );
    await scan(page);
    const noLightning = await scanEnd(page, 180_000);
    expect(noLightning.view).toBe('passkey-spark-lookup-failed');
    expect(noLightning.code).toBe('noLightning');
    expect(noLightning.text).toContain('This payment link offers no Lightning payment. The wallet cannot pay it.');
    await backToDesk(page);

    // A Lightning address of a third-party server that sends no CORS header: the server answers, the browser does not
    // hand the answer to the app, and the device pays nothing.
    const server = await thirdPartyAnswer(NO_CORS_HOST, '/.well-known/lnurlp/shop');
    expect(server).toEqual({ status: 200, cors: false });
    const seen = a.thirdParty.length;
    await showOnCamera(`shop@${NO_CORS_HOST}`);
    await scan(page);
    const cors = await scanEnd(page);
    expect(cors.view).toBe('passkey-spark-device-error');
    expect(cors.text).toContain("The wallet could not reach the receiver's server.");
    expect(
      a.thirdParty.slice(seen).filter((entry) => entry.host === NO_CORS_HOST && entry.status === 0),
    ).not.toHaveLength(0);
    await backToDesk(page);

    // None of the four left a send in wallet-api.
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(0);
  });
});
