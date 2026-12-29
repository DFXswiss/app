/**
 * Lightning and Spark of the passkey wallet, run on the DEV pair of the harness, whose sync service runs wallet-api's
 * Spark simulator (`wallet-sync-dev`, compose.yml, the test-only entrypoint `sync-hermetic` of wallet-api's build target
 * `e2e`; e2e-stack/README.md, "Spark in DEV"): the DEV build of the app on http://localhost:3003, front-api-dev,
 * wallet-api in DEV with its own database and its sync service. Nothing leaves the sandbox network; the simulator's
 * money is play money in its own ledger.
 *
 * Spark is on exactly when wallet-api's config has the spark family on: the app has no switch of its own for it. Every
 * case reads wallet-api in DEV first and follows what it finds: without the spark family only the off positions below run; the cases
 * that scan a code to pay need wallet-api's destination check (`features.destinationCheck`), as the send page otherwise
 * takes Bitcoin recipients only; the case of a Lightning address and an LNURL-pay needs its LNURL lookup
 * (`walletLookups.lnurl`), without which its destination check refuses such a code; the passkey confirmation needs
 * `transactionPasskeyConfirmation` and the e-mail account `emailPasswordLogin`. While one of them is off, cases 1,
 * 3 to 6 and 8 to 10 are skipped with that reason, while cases 7 and 8 run in both positions of the lookup
 * (case 7 refuses its codes while it is off and pays them while it is on). Cases 2,
 * 7 and 11 to 20 never skip for a switch: while the spark family, the destination check or the network Lightning is off,
 * cases 11 to 19 prove that a scanned invoice is refused, case 20 a pasted and an entered one, case 7, also while the LNURL
 * lookup is off, a Lightning address and an LNURL-pay, and all that no Lightning payment starts. While only the network Spark is
 * off, cases 2 and 16 prove the same for a Spark address in place of paying it, and case 18 in place of its withdrawal.
 * While only the network Lightning is off, cases 2 and 16 also prove that wallet-api takes the payment to a Spark address;
 * it ends unsigned for want of money, because the faucet, which pays only invoices, can bring the payer none. The
 * spark family counts as off while wallet-api offers neither network, as in the app. Case 2 proves that a BIP-21 code with an address
 * goes on-chain only while the destination check is off; with only the spark family or the network Lightning off it accepts
 * the amount screen or a refusal. While the account of case 14 or 17 is off, that case scans nothing and proves only that this build offers no
 * such account. Cases 18 and 19 change the config only while the app has `walletLiveUpdates` on; while it is off they prove
 * that nothing reads the config again and that leaving closes the payment unsigned. Cases 11 and 13 to 20 reach
 * these proofs only once the pinned wallet package can cancel (`CANCEL_SEND` below); until then they are skipped.
 *
 * Owns no route: everything happens on /wallet, which auth.spec.ts claims (registry/auth-account.ts).
 *
 * Two wallets, A and R, two devices with two accounts; case 3 adds a third for its wrong key. The cases, each from the
 * screen a visitor sees, with the visitor's action, checked on the screen and then in what arrived (the receiver's screen, the third-party server,
 * wallet-api's rows):
 * 1. receive by a Lightning invoice in sats and one in CHF, which the simulator's faucet pays (the visitor describes
 *    them `faucet`), until the screen says paid by itself; the Lightning balance in sats and CHF and the history;
 * 2. send by a QR code rendered as an image and played as the camera: a BOLT11 invoice of R, BIP-21 with an
 *    address and `lightning=`, prepared only after the answer of its destination check, R's Spark address; a plain Bitcoin address is labelled on-chain;
 * 3. the passkey confirmation of a Lightning send (wallet-api feature `transactionPasskeyConfirmation`, the DFX
 *    TransactionConfirmer of the session): the right passkey pays; a wrong key is refused and nothing is signed;
 * 4. an e-mail account confirms its Lightning send with its wallet password (no passkey on the device);
 * 5. unfinished payments: taken up only with the record this device holds; without it the row can only be declined;
 * 6. the refusal of an invoice that expired before it was scanned;
 * 7. a third-party LNURL server (a stand-in of the browser, fixtures/third-party.ts): a Lightning address and a plain
 *    LNURL-pay, whose invoice the device fetches itself and pays exactly; one left at its offer is closed unsigned: by the
 *    browser's back where the pinned package can cancel (`CANCEL_SEND` below), else by the Back of the offer; an
 *    LNURL-pay over plain http is refused and never asked;
 * 8. a DFX payment link (OpenCryptoPay) scanned from the camera: what the harness answers today. While the lookup is
 *    off, wallet-api's destination check refuses it and nothing is looked up or created; while it is on, the lookup ends
 *    without an offer, because the DFX API of the harness issues no Lightning invoice for a payment link, and nothing is
 *    signed;
 * 9. the wallet's own Lightning address on Receive (wallet-api feature `lightningAddress`): its QR code decodes to the
 *    DEV build's `https://<app host>/pl?lightning=` link with the LNURL of `https://<domain>/.well-known/lnurlp/<name>`,
 *    and Copy hands over the plain address; that link, opened as a phone camera opens it, shows the address on /pl with
 *    Open in a Lightning wallet and asks the address domain nothing. The harness registers the address under the DEV
 *    build's own domain `dev.dfx.swiss` (compose.yml, wallet-sync-dev); the case is skipped only while the feature is off;
 * 10. the same checks as 9 for a password session: an e-mail account, whose seed its wallet password opens
 *    (CONTRIBUTING.md, "Password wallets are equal to PRF wallets"); also skipped while `emailPasswordLogin` is off;
 * 11. an invoice with an amount is prepared by itself, beside the destination check; left while it is prepared, its send is closed unsigned;
 *    so is one that failed and was started again with Try again, and left in the same moment that one is never created; left at
 *    the offer and scanned again while that close is still on its way, the same invoice is paid; skipped while the app's
 *    pinned wallet package cannot cancel (`CANCEL_SEND` below);
 * 12. the position without `cancelSend`: such an invoice waits for Continue, and nothing is created before it; skipped
 *    once the pinned package can cancel;
 * 13. the destination check names another invoice than the scanned one (its held request asks about another): the
 *    payment prepared beside it is closed unsigned and nothing is offered; a new scan is paid; skipped as 11;
 * 14. case 11 for a password session: an e-mail account leaves while the check and the preparation are open, scans the
 *    same invoice again and pays, with its wallet password where `transactionPasskeyConfirmation` is on; skipped as 11. While `passwordWallet` of the app or
 *    `emailPasswordLogin` of wallet-api is off it proves instead that the sign-in offers no e-mail account;
 * 15. the destination check is refused by wallet-api, or gets no answer at all, after the payment beside it was created:
 *    each time that payment is closed unsigned and nothing is offered; a new scan is paid; skipped as 11;
 * 16. BIP-21 codes without a Bitcoin address are prepared beside their check as well: an invoice with its own amount
 *    (paid, not the amount of the code), an invoice without one and a Spark address (both over the amount of the code);
 *    skipped as 11;
 * 17. case 11 for a password wallet, whose passkey has no PRF: left while it is prepared, scanned again and paid,
 *    confirmed with that passkey where `transactionPasskeyConfirmation` is on; skipped as 11. While `passwordWallet` is off in the app or in wallet-api it proves instead that a
 *    passkey without PRF holds no wallet on this build;
 * 18. wallet-api withdraws only the network Lightning while the destination check is held (its config answer, changed in
 *    the browser): the prepared payment is closed unsigned before the check goes on, and once Lightning is back the page
 *    offers Continue and creates nothing by itself; skipped as 11. While the app has `walletLiveUpdates` off it withdraws
 *    nothing and is left with Back instead;
 * 19. wallet-api switches the destination check itself off while one is held (its config answer, changed in the browser):
 *    the prepared payment is closed unsigned, the camera is back, and the matching answer that still arrives opens and
 *    creates nothing; once the check is on again, the same code is prepared and paid; skipped as 11. While the app has
 *    `walletLiveUpdates` off as 18;
 * 20. case 11's start for an invoice pasted from the clipboard and one entered by hand: prepared beside the held check, and
 *    closed unsigned when it is left; skipped as 11.
 *
 * Not here, each for its reason (docs/test-architecture.md, the reality declaration of this file):
 * - a DFX payment link paid over Lightning: the DFX API of the harness issues no Lightning invoice for a payment link
 *   (it needs a change of the private DFX API for its local environment);
 * - a third-party server whose CORS refuses the device's request: the harness runs no third-party server, and Chromium
 *   applies no CORS check to the answer of the browser's stand-in;
 * - real Spark leaves, leaf swaps, the cryptographic check of the device's transfer signature, a real Lightning
 *   network, a real passkey provider, and mainnet: the simulator stands in for all of them.
 */

import type { Browser, Locator, Page, Request, Route } from '@playwright/test';
import jsQR from 'jsqr';
import { expect, isolateFromExternalHosts, test } from './fixtures';
import { btc, BUSINESS_HISTORY_SWITCH, followAppSwitch, historyRegion } from './fixtures/business-history';
import { allowHostedNames, HOSTED, pageApiFetch } from './fixtures/hosted-wallet';
import { expectLightningAddressPage, recordOpenedUris, recordRequestsTo } from './fixtures/lightning-address-page';
import {
  chooseDeskAction,
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  openManualRecipient,
  registerPasswordWallet,
  registerWallet,
  reloadUntilShown,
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
import { expectNoEmailLogin } from './fixtures/email-login';
import { followSwitch } from './fixtures/follow-switch';
import { expectNoPasswordWallet } from './fixtures/password-wallet';
import { lnurlEncode, MERCHANT_HOST, mainnetInvoice, standInLnurlServer } from './fixtures/third-party';
import { walletAccountOfCredential, walletApiFeature } from './fixtures/wallet-api';

test.use({ launchOptions: { args: sparkBrowserArgs() } });

// The DEV build is a mainnet build, whose destination check refuses the harness's regtest addresses: a valid
// mainnet address, which nothing here pays.
const MAINNET_ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';

/** wallet-api in DEV itself, past front-api (compose.tests.yml), as fixtures/wallet-api.ts names it. */
const WALLET_API_DEV_URL = process.env.E2E_WALLET_API_DEV_URL ?? 'http://wallet-api-dev:3000';

// Whether the `@dfx.swiss/react` the app pins has `cancelSend` (DFXswiss/packages#430); 2.0.0-beta.15 has not. The
// version bump that brings it sets this to true. It is never read from the screen: with the wrong value case 12 fails,
// or cases 11 and 13 to 20.
const CANCEL_SEND = false;

// The cases that prove what a scan does while the spark family, the destination check or a network is off (scanPaysOn);
// the others are skipped without the spark family.
const PROVES_OFF = /^(2|7|1[1-9]|20)\. /;

/** A Spark address of mainnet (src/__tests__/passkey-spark-ahead.test.tsx), which nothing here pays. */
const SPARK_ADDRESS = 'spark1pgss9wdyrkavuyyv32hv5zyqqjp8d5zsrj4z2s8c5uzf6x9lg6t6qn8gdpffdh';

const SIGNATURE = /^\/v1\/wallet\/spark\/send\/[^/]+\/signature$/;
const CONFIRM = /^\/v1\/wallet\/spark\/send\/[^/]+\/confirm$/;
const CONFIRM_BEGIN = /^\/v1\/wallet\/spark\/send\/[^/]+\/confirm\/begin$/;
const DESTINATION = /^\/v1\/wallet\/destination$/;
const CREATE = /^\/v1\/wallet\/spark\/send$/;
const SEND = /^\/v1\/wallet\/spark\/send\/[^/]+$/;
const REFUSAL = /^\/v1\/wallet\/spark\/send\/[^/]+\/refusal$/;

const CONFIG = /^\/v1\/wallet\/config$/;

type Change = ((body: Record<string, unknown>) => Record<string, unknown>) | 'abort';

/**
 * Holds the `method` requests of `page` to the DEV build's API host whose path matches `path`, until `release` lets
 * them go on to wallet-api: unchanged, or with the body `change` makes of theirs. With `abort` they never arrive.
 */
async function holdRequests(
  page: Page,
  method: string,
  path: RegExp,
  change?: Change,
): Promise<{ held: () => number; release: () => Promise<void> }> {
  let held = 0;
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const matches = (url: URL): boolean => url.hostname === HOSTED[SPARK_ENV].apiHost && path.test(url.pathname);
  const hold = async (route: Route): Promise<void> => {
    if (route.request().method() === method) {
      held += 1;
      await gate;
      if (change === 'abort') return route.abort('connectionfailed');
      if (change) {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        return route.continue({ postData: JSON.stringify(change(body)) });
      }
    }
    await route.continue();
  };
  await page.route(matches, hold);
  return {
    held: () => held,
    release: async () => {
      open();
      await page.unroute(matches, hold);
    },
  };
}

/** wallet-api's route of the LNURL lookup. */
const LNURL_LOOKUPS = '/v1/wallet/lnurl/lookups';

/** Records what `page` sends to the DEV build's API host and the merchant from now on until `stop`, answered or not. */
function recordSent(page: Page): { sent: { host: string; method: string; path: string }[]; stop: () => void } {
  const sent: { host: string; method: string; path: string }[] = [];
  const record = (request: Request): void => {
    const url = new URL(request.url());
    if ([HOSTED[SPARK_ENV].apiHost, MERCHANT_HOST].includes(url.hostname)) {
      sent.push({ host: url.hostname, method: request.method(), path: url.pathname });
    }
  };
  page.on('request', record);
  return { sent, stop: () => page.off('request', record) };
}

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
 * Whether wallet-api in DEV has `feature` on, as the app reads it: one it names no signal for is off. Records the
 * position on the case.
 */
async function featureOn(feature: string): Promise<boolean> {
  const on = await walletApiFeature(feature, SPARK_ENV);
  test.info().annotations.push({ type: 'switch', description: `wallet-api:${feature}=${on ? 'on' : 'off'}` });
  return on;
}

/** Skips the case while wallet-api in DEV has `feature` off. Records the position on the case. */
async function followFeature(feature: string): Promise<void> {
  const on = await featureOn(feature);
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
  // Whether wallet-api in DEV has the spark family on; without it A and R do not exist.
  let sparkFamily = false;
  const awake: (() => void)[] = [];
  const extra: { close: () => Promise<void> }[] = [];

  /** An invoice of R over `sats`, created on R's receive page, which stays open until the case leaves it. */
  async function invoiceOfR(sats: number, description: string): Promise<{ invoice: string; receive: Locator }> {
    return createSparkInvoice(r.page, String(sats), 'sats', description);
  }

  /**
   * Whether a scan can start a payment on `network`: wallet-api in DEV has the spark family and its destination check on
   * and offers that network. All three are recorded on the case, which never skips for them. While one is off this proves
   * what a scan then does, and what the case would pay on that network ends there: an invoice, or for Spark a Spark
   * address with an amount, is refused, or, with `onChain`, the address of a BIP-21 code is taken while the check is off
   * (with the check on, taken or refused), and no Lightning payment is offered or requested. With `lnurl` it needs the
   * LNURL lookup as well, and a Lightning address and an LNURL-pay are refused, their server and the lookup never asked. `give` hands the code to the page, by the
   * camera unless the case names another way. Without the spark family the wallet is a new one, else A.
   */
  async function scanPaysOn({
    network = 'Lightning',
    onChain = false,
    lnurl = false,
    give = scanCode,
  }: {
    network?: 'Lightning' | 'Spark';
    onChain?: boolean;
    lnurl?: boolean;
    give?: (page: Page, text: string) => Promise<void>;
  } = {}): Promise<boolean> {
    test.info().annotations.push({ type: 'switch', description: `wallet-api:spark=${sparkFamily ? 'on' : 'off'}` });
    const check = await featureOn('destinationCheck');
    const offered = (await sparkConfig()).networks?.[network] === true;
    test
      .info()
      .annotations.push({ type: 'switch', description: `wallet-api:networks.${network}=${offered ? 'on' : 'off'}` });
    const lookups = !lnurl || (await sparkLookupsOn());
    if (lnurl) {
      const position = lookups ? 'on' : 'off';
      test.info().annotations.push({ type: 'switch', description: `wallet-api:walletLookups.lnurl=${position}` });
    }
    if (sparkFamily && check && offered && lookups) return true;
    const page = sparkFamily ? a.page : await walletWithoutSpark();
    const { sent, stop } = recordSent(page);
    const invoice = mainnetInvoice({ sats: 1_100, description: 'nothing pays it' });
    let codes = [onChain ? `bitcoin:${MAINNET_ADDRESS}?amount=0.000011&lightning=${invoice}` : invoice];
    if (network === 'Spark') codes = [`bitcoin:?amount=0.000011&lightning=${SPARK_ADDRESS}`];
    if (lnurl) codes = [`shop@${MERCHANT_HOST}`, lnurlEncode(`https://${MERCHANT_HOST}/lnurlp/plain`)];
    // The refusal of the send page (a text entered by hand: of its field), or, where only the network is off, the page
    // that names it as not available.
    const refused = page
      .getByTestId(
        sparkFamily && check && !offered
          ? /^passkey-(send-(recipient-invalid|destination-error)|spark-destination-unavailable)$/
          : /^passkey-send-(recipient-invalid|destination-error)$/,
      )
      .or(page.getByTestId('passkey-send-address-error').filter({ hasText: /\S/ }));
    const amount = page.getByTestId('passkey-send-amount');
    // With the check on, wallet-api decides whether such a code still pays its address.
    const end = !onChain ? refused : check ? amount.or(refused) : amount;
    for (const code of codes) {
      await give(page, code);
      await expect(end.first()).toBeVisible({ timeout: 90_000 });
      await page.waitForTimeout(5_000);
      await expect(page.getByTestId(/^passkey-spark-send-/)).toHaveCount(0);
      const entered = page.getByRole('dialog', { name: 'Enter address' });
      if (await entered.isVisible()) await page.keyboard.press('Escape');
      await backToDesk(page);
    }
    stop();
    // The session of a wallet with the spark family asks wallet-api by itself; only a send is barred there.
    const barred = sparkFamily ? '/v1/wallet/spark/send' : '/v1/wallet/spark';
    expect(sent.filter(({ method, path }) => path.startsWith(barred) && (!sparkFamily || method === 'POST'))).toEqual(
      [],
    );
    if (!check) expect(sent.filter(({ path }) => DESTINATION.test(path))).toEqual([]);
    // Such a code ends before its server or wallet-api's lookup is asked.
    expect(sent.filter(({ host, path }) => host === MERCHANT_HOST || path.startsWith(LNURL_LOOKUPS))).toEqual([]);
    return false;
  }

  /**
   * What is left of a case that has just proved what an invoice does (scanPaysOn): while only the network Lightning is
   * off, a payment of A to the Spark address of R still starts, `beside` the held destination check from a BIP-21 code
   * with an amount, else from the plain address on Continue. The faucet pays only an invoice, and wallet-api issues none
   * then, so A has no money and no offer can come. The proof is wallet-api's one row: the scanned address and amount,
   * taken by the sync service, which ends it for want of money and nothing else, never signed.
   */
  async function sparkStartsWithoutLightning({ beside }: { beside: boolean }): Promise<void> {
    // Without the family or the check, scanPaysOn was the whole proof.
    if (!sparkFamily || !(await featureOn('destinationCheck'))) return;
    if (!(await scanPaysOn({ network: 'Spark' }))) return;
    const { page, accountId } = a;
    expect(await sparkBalance(page)).toBe(0);
    const before = (await sparkSends(accountId)).length;
    const address = await openSparkAddress(r.page);
    expect(address).toMatch(/^spark1/);
    await leaveReceive(r.page);
    const rows = async (): Promise<(string | null)[][]> =>
      (await sparkSendsSince(accountId, before)).map((send) => [
        send.destination,
        send.amount_sats,
        send.status,
        send.error_code,
        send.signed_at,
      ]);
    const unpaid = [[address, beside ? '1550' : '1500', 'failed', 'insufficient-funds', null]];
    if (beside) {
      const check = await holdRequests(page, 'POST', DESTINATION);
      await scanCode(page, `bitcoin:?amount=0.0000155&lightning=${address}`);
      await expect.poll(check.held, { timeout: 90_000 }).toBe(1);
      await expect.poll(rows, { timeout: 60_000 }).toEqual(unpaid);
      await expect(page.getByTestId(/^passkey-spark-send-(payment|confirm)$/)).toHaveCount(0);
      await check.release();
    } else {
      await scanCode(page, address);
      const entry = page.getByTestId('passkey-spark-send-entry');
      await expect(entry).toBeVisible({ timeout: 90_000 });
      await entry.getByRole('textbox').first().fill('1500');
      expect(await rows()).toEqual([]);
      await entry.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect.poll(rows, { timeout: 60_000 }).toEqual(unpaid);
    }
    await expect(page.getByTestId(/^passkey-spark-send-(failed|done)$/).first()).toBeVisible({ timeout: 120_000 });
    await backToDesk(page);
    expect(await rows()).toEqual(unpaid);
  }

  /** Opens Send with `text` as a QR code in front of the camera. */
  async function scanCode(page: Page, text: string): Promise<void> {
    await showOnCamera(text);
    await scan(page);
  }

  /** Opens Send with nothing in front of the camera and pastes `text` from the browser's clipboard. */
  async function pasteCode(page: Page, text: string): Promise<void> {
    await page
      .context()
      .grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(await sparkOrigin()).origin });
    clearCamera();
    await scan(page);
    await page.evaluate((copied) => navigator.clipboard.writeText(copied), text);
    await page.getByRole('button', { name: 'Paste', exact: true }).click();
  }

  /** The same with `text` typed into the field of Enter; one the field itself refuses cannot be continued. */
  async function enterCode(page: Page, text: string): Promise<void> {
    clearCamera();
    await scan(page);
    const { dialog, field } = await openManualRecipient(page, SPARK_ENV);
    await field.fill(text);
    const go = dialog.getByRole('button', { name: 'Continue', exact: true });
    if (await go.isEnabled()) await go.click();
  }

  /** A new passkey wallet of the DEV build while wallet-api has the spark family off, on its desk. */
  async function walletWithoutSpark(): Promise<Page> {
    const { context, page } = await sparkPage(browser);
    extra.push(context);
    await installPrfAuthenticator(page);
    await openSparkWallet(page);
    await registerWallet(page, 'Lightning off');
    return page;
  }

  /** A new e-mail account on a device of its own, up to its desk with the Lightning balance. */
  async function newEmailWallet(name: string): Promise<{
    page: Page;
    accountId: string;
    password: string;
    requests: ReturnType<typeof recordApiAnswers>;
  }> {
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
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel('E-mail address').fill(`spark-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByLabel('Wallet name').fill(name);
    const registered = page.waitForResponse((response) => response.url().endsWith('/v1/wallet/email/register'));
    await page.getByRole('button', { name: 'Create wallet' }).click();
    const { accountId } = (await (await registered).json()) as { accountId: string };
    await expectDesk(page);
    await expect(page.getByTestId('passkey-spark-sats').first()).toBeVisible({ timeout: 120_000 });
    return { page, accountId, password, requests };
  }

  /**
   * A scans `invoice` while its destination check is held: wallet-api holds the payment meanwhile. The check then goes
   * on with `change`, which makes it end without a match: the page shows the refusal, whose text this returns, and
   * offers nothing, and wallet-api closed the payment unsigned. The camera sees no code any more by then.
   */
  async function refusedBesideCheck(invoice: string, change: Change): Promise<string> {
    const { page, accountId } = a;
    const before = (await sparkSends(accountId)).length;
    const check = await holdRequests(page, 'POST', DESTINATION, change);
    await showOnCamera(invoice);
    await scan(page);
    await expect.poll(check.held, { timeout: 90_000 }).toBe(1);
    await expect
      .poll(async () => (await sparkSendsSince(accountId, before)).map((send) => send.status), { timeout: 60_000 })
      .toEqual(['prepared']);
    clearCamera();
    await check.release();
    const refusal = await scanEnd(page);
    expect(refusal.view).toBe('alert');
    await expect(page.getByTestId(/^passkey-spark-send-(payment|confirm)$/)).toHaveCount(0);
    await expect
      .poll(async () => (await sparkSendsSince(accountId, before)).map((send) => send.status), { timeout: 60_000 })
      .toEqual(['refused']);
    const [closed] = await sparkSendsSince(accountId, before);
    expect([closed.signed_at, closed.published_at]).toEqual([null, null]);
    await backToDesk(page);
    return refusal.text;
  }

  /**
   * A scans `invoice` with its destination check held until wallet-api holds the payment prepared; then wallet-api's own config
   * answer changes with `change` in the browser, and the window gets the focus. With `walletLiveUpdates` of the app the
   * open wallet reads the config again: the payment is closed unsigned while the check is still held, and the case goes
   * on with what this returns. Without it nothing reads the config: the payment stays until the page is left, which
   * closes it unsigned, and this returns nothing.
   */
  async function configChangesBesideCheck(
    invoice: string,
    change: (config: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<
    | { releaseCheck: () => Promise<void>; restoreConfig: () => Promise<void>; sendStatuses: () => Promise<string[]> }
    | undefined
  > {
    const live = followSwitch('walletLiveUpdates');
    const { page, accountId } = a;
    const before = (await sparkSends(accountId)).length;
    const sendStatuses = async (): Promise<string[]> =>
      (await sparkSendsSince(accountId, before)).map((send) => send.status);
    const check = await holdRequests(page, 'POST', DESTINATION);
    await showOnCamera(invoice);
    await scan(page);
    await expect.poll(check.held, { timeout: 90_000 }).toBe(1);
    await expect.poll(sendStatuses, { timeout: 60_000 }).toEqual(['prepared']);
    const [{ id }] = await sparkSendsSince(accountId, before);
    const since = a.requests.length;
    // That very payment is closed unsigned, by the request the page sends for it from now on.
    const expectClosedUnsigned = async (): Promise<void> => {
      await expect.poll(sendStatuses, { timeout: 60_000 }).toEqual(['refused']);
      const [closed] = await sparkSendsSince(accountId, before);
      expect([closed.id, closed.signed_at, closed.published_at]).toEqual([id, null, null]);
      const refusals = (): number[] =>
        a.requests
          .slice(since)
          .filter(({ path }) => REFUSAL.test(path) && path.includes(`/${id}/`))
          .map(({ status }) => status);
      await expect.poll(() => refusals().at(-1) ?? 0, { timeout: 60_000 }).toBeGreaterThanOrEqual(200);
      expect(refusals().at(-1)).toBeLessThan(300);
    };

    let changed = 0;
    const isConfig = (url: URL): boolean => url.hostname === HOSTED[SPARK_ENV].apiHost && CONFIG.test(url.pathname);
    const answer = async (route: Route): Promise<void> => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = await route.fetch(pageApiFetch(route.request()));
      await route.fulfill({ response, json: change((await response.json()) as Record<string, unknown>) });
      changed += 1;
    };
    const focus = (): Promise<unknown> => page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.route(isConfig, answer);
    const { sent, stop } = recordSent(page);
    await focus();
    if (!live) {
      await page.waitForTimeout(5_000);
      stop();
      expect(sent.filter(({ path }) => CONFIG.test(path))).toEqual([]);
      await page.unroute(isConfig, answer);
      expect(await sendStatuses()).toEqual(['prepared']);
      await backToDesk(page);
      await check.release();
      await expectClosedUnsigned();
      return undefined;
    }
    stop();
    await expect.poll(() => changed, { timeout: 60_000 }).toBeGreaterThan(0);
    await expectClosedUnsigned();
    return {
      releaseCheck: check.release,
      restoreConfig: async () => {
        await page.unroute(isConfig, answer);
        await focus();
      },
      sendStatuses,
    };
  }

  /** The confirming click asks the wallet password; the device checks it and signs the challenge bound to the send. */
  async function confirmWithPassword(page: Page, password: string): Promise<void> {
    await page
      .getByTestId(/^passkey-spark-(send|merchant)-confirm$/)
      .getByRole('button', { name: 'Confirm and send', exact: true })
      .click();
    const prompt = page.getByRole('dialog', { name: 'Confirm the payment' });
    await expect(prompt).toBeVisible({ timeout: 30_000 });
    await prompt.getByLabel('Password', { exact: true }).fill(password);
    await prompt.getByRole('button', { name: 'Confirm', exact: true }).click();
  }

  test.beforeAll(async ({ browser: shared }) => {
    test.setTimeout(600_000);
    browser = shared;
    // As the app reads it (sparkOn of passkey-spark.tsx): the family with at least one of its networks.
    const { families, networks } = await sparkConfig();
    sparkFamily = families?.spark === true && (networks?.Spark === true || networks?.Lightning === true);
    if (!sparkFamily) return;
    a = await newSparkWallet(browser, 'Lightning A');
    await a.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: await sparkOrigin() });
    r = await newSparkWallet(browser, 'Lightning R');
    awake.push(keepWalletAwake(a.page), keepWalletAwake(r.page));
  });

  test.beforeEach(() => {
    const proves = PROVES_OFF.test(test.info().title);
    test.skip(!sparkFamily && !proves, `wallet-api in ${SPARK_ENV} has the spark family off`);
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
    if (!(await scanPaysOn({ onChain: true }))) return sparkStartsWithoutLightning({ beside: false });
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
    // wallet-api decides which part is paid: nothing starts before the answer of its check, which is held for it, and
    // with a package that can cancel the offer then comes without Continue.
    const check = await holdRequests(page, 'POST', DESTINATION);
    await showOnCamera(`bitcoin:${MAINNET_ADDRESS}?amount=0.000013&lightning=${bip21.invoice}`);
    await scan(page);
    await expect.poll(check.held, { timeout: 90_000 }).toBe(1);
    await page.waitForTimeout(5_000);
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(1);
    await check.release();
    const bipOffer = CANCEL_SEND ? await readSparkOffer(page) : await scannedOffer(page);
    expect(bipOffer.amount).toBe(1_300);
    expect((await confirmOffer(page)).outcome).toBe('published');
    await expectReceivePaid(bip21.receive);
    await leaveReceive(r.page);
    await backToDesk(page);

    // The Spark address of R: R's balance grows by exactly the amount, A's falls by the total of the offer. A desk reads
    // its balance only every few seconds, so both first show the two payments above, and only the desk shows it: A leaves
    // the send page before its balance is read.
    const rBefore = rStart + 1_000 + 1_300;
    const aBefore = aStart + 20_000 - b.offer.total - bipOffer.total;
    await expectSparkBalance(r.page, rBefore);
    await expectSparkBalance(page, aBefore);
    const amounts = ['1000', '1300'];
    if (await scanPaysOn({ network: 'Spark' })) {
      const sparkAddress = await openSparkAddress(r.page);
      expect(sparkAddress).toMatch(/^spark1/);
      await leaveReceive(r.page);
      const sp = await payScanned(a, sparkAddress, 1_500);
      expect(sp.offer.amount).toBe(1_500);
      expect(sp.end.outcome).toBe('published');
      await backToDesk(page);
      await expectSparkBalance(r.page, rBefore + 1_500);
      await expectSparkBalance(page, aBefore - sp.offer.total);
      amounts.push('1500');
    }

    const sends = await sparkSendsSince(a.accountId, sendsBefore);
    expect(sends.map((send) => [send.status, send.amount_sat])).toEqual(amounts.map((sats) => ['published', sats]));

    // A plain Bitcoin address: the on-chain send of the wallet, labelled as not Lightning.
    await showOnCamera(MAINNET_ADDRESS);
    await scan(page);
    const label = page.getByTestId('passkey-send-on-chain');
    await expect(label).toBeVisible({ timeout: 60_000 });
    expect(flat(await label.innerText())).toBe(
      'Bitcoin (on-chain) This payment goes to the Bitcoin network, not over Lightning.',
    );
    await expect(page.getByTestId('passkey-send-amount')).toBeVisible();
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(amounts.length);
    await backToDesk(page);
  });

  test('3. the passkey confirms a Lightning send: the right passkey pays, a wrong key is refused and nothing is signed', async () => {
    test.setTimeout(600_000);
    await followDestinationCheck();
    const page = a.page;
    await followFeature('transactionPasskeyConfirmation');
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(page, 10_000);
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
    await followDestinationCheck();
    await followFeature('emailPasswordLogin');
    const { page, accountId, password, requests } = await newEmailWallet('Lightning e-mail');
    await receiveFromFaucet(page, 10_000);

    const invoice = await invoiceOfR(1_000, 'e-mail account');
    const since = requests.length;
    await showOnCamera(invoice.invoice);
    await scan(page);
    await scannedOffer(page);
    await confirmWithPassword(page, password);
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
    await followDestinationCheck();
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
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    if (!(await scanPaysOn({ lnurl: true }))) return;
    const page = a.page;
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

    // Left at the offer: wallet-api closes the prepared payment unsigned. With cancelSend by the browser's back, which
    // declines nothing itself; without it only the Back of the offer closes a payment.
    await showOnCamera(lnurlEncode(`https://${MERCHANT_HOST}/lnurlp/plain`));
    await scan(page);
    expect((await scannedOffer(page, 2_100)).amount).toBe(2_100);
    clearCamera();
    if (CANCEL_SEND) {
      await page.goBack();
      await expectDesk(page);
    } else {
      await page
        .getByTestId(/^passkey-spark-(send|merchant)-confirm$/)
        .getByRole('button', { name: 'Back', exact: true })
        .click();
    }
    await expect
      .poll(async () => (await sparkSendsSince(a.accountId, sendsBefore)).map((send) => send.status), {
        timeout: 60_000,
      })
      .toEqual(['published', 'published', 'refused']);
    const left = (await sparkSendsSince(a.accountId, sendsBefore))[2];
    expect([left.signed_at, left.published_at]).toEqual([null, null]);
    await backToDesk(page);

    // An LNURL-pay over plain http: the wallet does not pay such a server, and the browser never asks it.
    const asked = a.lnurlServer.requests.length;
    await showOnCamera(lnurlEncode(`http://${MERCHANT_HOST}/lnurlp/plain`));
    await scan(page);
    const host = await scanEnd(page);
    expect(host.text).toContain('leads to a server the wallet does not pay');
    expect(a.lnurlServer.requests.slice(asked)).toHaveLength(0);
    await backToDesk(page);
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(3);
  });

  test('8. a DFX payment link scanned from the camera: refused while the lookup is off, no offer while it is on; nothing signed', async () => {
    test.setTimeout(600_000);
    await followDestinationCheck();
    const lookupsOn = await sparkLookupsOn();
    test.info().annotations.push({
      type: 'switch',
      description: `wallet-api:walletLookups.lnurl=${lookupsOn ? 'on' : 'off'}`,
    });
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
    await expectOwnLightningAddressQr(page);
  });

  test('11. an invoice with an amount left before the confirmation is closed unsigned, and the same invoice scanned again is paid', async () => {
    test.setTimeout(600_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: case 12 checks this position');
    if (!(await scanPaysOn())) return;
    const page = a.page;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(page, 10_000);
    const sendsBefore = (await sparkSends(a.accountId)).length;
    const { invoice, receive } = await invoiceOfR(1_700, 'left and scanned again');

    // The scan starts the preparation without Continue, beside the destination check: wallet-api holds the send while the
    // check is still held, and no payment is shown before its answer. The device's reads of the send are held too, so it
    // is still being prepared for the wallet when the view is left; once they go on, the device closes it unsigned.
    const payment = page.getByTestId('passkey-spark-send-payment');
    const offer = page.getByTestId('passkey-spark-send-confirm');
    const preparation = await holdRequests(page, 'GET', SEND);
    const check = await holdRequests(page, 'POST', DESTINATION);
    await showOnCamera(invoice);
    await scan(page);
    await expect.poll(check.held, { timeout: 90_000 }).toBe(1);
    await expect
      .poll(async () => (await sparkSendsSince(a.accountId, sendsBefore)).length, { timeout: 60_000 })
      .toBe(1);
    await expect(payment.or(offer)).toHaveCount(0);
    await check.release();
    await expect(payment).toBeVisible({ timeout: 90_000 });
    await expect(payment).toContainText(invoice);
    await expect(payment).toContainText('1700 sats');
    await expect.poll(preparation.held, { timeout: 60_000 }).toBeGreaterThan(0);
    await expect(offer).toHaveCount(0);
    await backToDesk(page);
    await preparation.release();
    await expect
      .poll(async () => (await sparkSendsSince(a.accountId, sendsBefore)).map((send) => send.status), {
        timeout: 60_000,
      })
      .toEqual(['refused']);

    // The next payment fails: none of its requests to create it arrives.
    const isCreate = (url: URL): boolean => url.hostname === HOSTED[SPARK_ENV].apiHost && CREATE.test(url.pathname);
    const lose = (route: Route): Promise<void> =>
      route.request().method() === 'POST' ? route.abort('connectionfailed') : route.fallback();
    const failed = page.getByTestId('passkey-spark-send-failed');
    const failToStart = async (): Promise<void> => {
      await page.route(isCreate, lose);
      await showOnCamera(invoice);
      await scan(page);
      await expect(failed).toBeVisible({ timeout: 90_000 });
      clearCamera();
      await page.unroute(isCreate, lose);
      expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(1);
    };

    // Try again and Back in one task of the browser: the wallet has started the payment anew, and the page still shows the
    // failed one. Leaving cancels the new one, so it is never created; one that was not cancelled would stay prepared.
    await failToStart();
    const stillFailed = await failed.evaluate((view) => {
      const press = (name: string): void => {
        const button = Array.from(view.querySelectorAll('button')).find(
          (candidate) => candidate.textContent?.trim() === name,
        );
        if (!button) throw new Error(`the failed payment has no button ${name}`);
        button.click();
      };
      press('Try again');
      const shown = view.isConnected && view.getClientRects().length > 0;
      press('Back');
      return shown;
    });
    expect(stillFailed).toBe(true);
    await backToDesk(page);
    await page.waitForTimeout(10_000);
    expect((await sparkSendsSince(a.accountId, sendsBefore)).map((send) => send.status)).toEqual(['refused']);

    // Left once the page shows the new attempt, while the device's reads of its send are held: it is closed unsigned.
    await failToStart();
    const replacement = await holdRequests(page, 'GET', SEND);
    await failed.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect
      .poll(async () => (await sparkSendsSince(a.accountId, sendsBefore)).length, { timeout: 60_000 })
      .toBe(2);
    await expect.poll(replacement.held, { timeout: 60_000 }).toBeGreaterThan(0);
    await expect(offer).toHaveCount(0);
    await backToDesk(page);
    await replacement.release();
    await expect
      .poll(async () => (await sparkSendsSince(a.accountId, sendsBefore)).map((send) => send.status), {
        timeout: 60_000,
      })
      .toEqual(['refused', 'refused']);

    // Left at the offer by its Back, with the same code still in front of the camera and the close of the send held on
    // its way: the new scan is prepared by itself at once, and is paid by a send of its own once the close arrived.
    await showOnCamera(invoice);
    await scan(page);
    expect((await readSparkOffer(page)).amount).toBe(1_700);
    const close = await holdRequests(page, 'POST', REFUSAL);
    await offer.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(payment).toBeVisible({ timeout: 90_000 });
    await expect.poll(close.held, { timeout: 60_000 }).toBe(1);
    expect((await sparkSendsSince(a.accountId, sendsBefore)).map((send) => send.status)).toEqual([
      'refused',
      'refused',
      'prepared',
    ]);
    await close.release();
    expect((await readSparkOffer(page)).amount).toBe(1_700);
    expect((await confirmOffer(page)).outcome).toBe('published');
    await expectReceivePaid(receive);
    await leaveReceive(r.page);
    await backToDesk(page);
    await expect
      .poll(async () => (await sparkSendsSince(a.accountId, sendsBefore)).map((send) => send.status), {
        timeout: 60_000,
      })
      .toEqual(['refused', 'refused', 'refused', 'published']);
    const left = (await sparkSendsSince(a.accountId, sendsBefore)).slice(0, 3);
    expect(left.map((send) => [send.signed_at, send.published_at])).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ]);
  });

  test('12. without cancelSend in the pinned package an invoice with an amount waits for Continue, and nothing is created before it', async () => {
    test.setTimeout(600_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(CANCEL_SEND, 'the pinned @dfx.swiss/react has cancelSend: case 11 checks this position');
    if (!(await scanPaysOn())) return;
    const page = a.page;
    const sendsBefore = (await sparkSends(a.accountId)).length;
    const { invoice } = await invoiceOfR(1_700, 'waits for Continue');
    await showOnCamera(invoice);
    await scan(page);
    const entry = page.getByTestId('passkey-spark-send-entry');
    await expect(entry.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled({ timeout: 90_000 });
    await page.waitForTimeout(5_000);
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(0);
    await backToDesk(page);
    await leaveReceive(r.page);
  });

  test('13. a destination check that names another invoice closes the prepared payment unsigned, and a new scan is paid', async () => {
    test.setTimeout(600_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: nothing is prepared beside the check');
    if (!(await scanPaysOn())) return;
    const page = a.page;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(page, 10_000);
    const sendsBefore = (await sparkSends(a.accountId)).length;
    const { invoice, receive } = await invoiceOfR(1_800, 'refused by the check');

    // The check asks about another invoice, so wallet-api's own answer names something else than the scanned code.
    const other = mainnetInvoice({ sats: 1_800, description: 'another invoice' });
    expect(await refusedBesideCheck(invoice, (body) => ({ ...body, input: other }))).toContain(
      'The server named another destination than the code you scanned.',
    );

    await showOnCamera(invoice);
    await scan(page);
    expect((await readSparkOffer(page)).amount).toBe(1_800);
    expect((await confirmOffer(page)).outcome).toBe('published');
    await expectReceivePaid(receive);
    await leaveReceive(r.page);
    await backToDesk(page);
    expect((await sparkSendsSince(a.accountId, sendsBefore)).map((send) => send.status)).toEqual([
      'refused',
      'published',
    ]);
  });

  test('14. an e-mail account: an invoice with an amount left while it is prepared is closed unsigned, scanned again it is paid with the password', async () => {
    test.setTimeout(600_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: case 4 pays after Continue');
    // Both positions are recorded before either ends the case. The e-mail sign-in needs the app's switch and wallet-api's.
    const app = followSwitch('passwordWallet');
    const walletApi = await featureOn('emailPasswordLogin');
    if (!app || !walletApi) {
      const context = await browser.newContext();
      extra.push(context);
      const signIn = await context.newPage();
      await isolateFromExternalHosts(signIn);
      await expectNoEmailLogin(signIn, SPARK_ENV);
      return;
    }
    if (!(await scanPaysOn())) return;
    const asks = await featureOn('transactionPasskeyConfirmation');
    const { page, accountId, password, requests } = await newEmailWallet('Lightning e-mail ahead');
    await receiveFromFaucet(page, 10_000);
    const { invoice, receive } = await invoiceOfR(1_900, 'e-mail account ahead');

    // Left while both the check and the preparation are open. What the page sends is recorded from here to the end.
    const { sent, stop } = recordSent(page);
    const check = await holdRequests(page, 'POST', DESTINATION);
    await showOnCamera(invoice);
    await scan(page);
    await expect.poll(check.held, { timeout: 90_000 }).toBe(1);
    await expect.poll(async () => (await sparkSends(accountId)).length, { timeout: 60_000 }).toBe(1);
    await backToDesk(page);
    await check.release();
    await expect
      .poll(async () => (await sparkSends(accountId)).map((send) => send.status), { timeout: 60_000 })
      .toEqual(['refused']);

    // Scanned again: the offer comes without Continue, and the password confirms it where wallet-api asks for a
    // confirmation; else the click alone sends it, without the prompt.
    await showOnCamera(invoice);
    await scan(page);
    expect((await readSparkOffer(page)).amount).toBe(1_900);
    const since = requests.length;
    if (asks) await confirmWithPassword(page, password);
    expect((await (asks ? sparkSendEnd(page) : confirmOffer(page))).outcome).toBe('published');
    stop();
    if (!asks) expect(sent.filter(({ path }) => CONFIRM_BEGIN.test(path) || CONFIRM.test(path))).toEqual([]);
    await expect(page.getByRole('dialog', { name: 'Confirm the payment' })).toHaveCount(0);
    expect(statuses(requests, since, CONFIRM).filter((status) => status < 300)).toHaveLength(asks ? 1 : 0);
    await expectReceivePaid(receive);
    await leaveReceive(r.page);
    const sends = await sparkSends(accountId);
    expect(sends.map((send) => send.status)).toEqual(['refused', 'published']);
    expect([sends[0].signed_at, sends[0].published_at]).toEqual([null, null]);
  });

  test('15. a destination check that is refused or gets no answer closes the prepared payment unsigned, and a new scan is paid', async () => {
    test.setTimeout(900_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: nothing is prepared beside the check');
    if (!(await scanPaysOn())) return;
    const page = a.page;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(page, 10_000);
    const sendsBefore = (await sparkSends(a.accountId)).length;
    const { invoice, receive } = await invoiceOfR(1_450, 'refused or unanswered');

    // wallet-api's own refusal: the check asks about an invoice that has run out (case 6).
    const expired = mainnetInvoice({ sats: 1_450, description: 'expired', expirySeconds: 1 });
    await page.waitForTimeout(3_000);
    const since = a.requests.length;
    expect(await refusedBesideCheck(invoice, (body) => ({ ...body, input: expired }))).toMatch(/expired/i);
    expect(statuses(a.requests, since, DESTINATION).map((status) => status >= 400)).toEqual([true]);
    // The request of the check is lost on its way.
    await refusedBesideCheck(invoice, 'abort');

    await showOnCamera(invoice);
    await scan(page);
    expect((await readSparkOffer(page)).amount).toBe(1_450);
    expect((await confirmOffer(page)).outcome).toBe('published');
    await expectReceivePaid(receive);
    await leaveReceive(r.page);
    await backToDesk(page);
    expect((await sparkSendsSince(a.accountId, sendsBefore)).map((send) => send.status)).toEqual([
      'refused',
      'refused',
      'published',
    ]);
  });

  test('16. BIP-21 codes without a Bitcoin address are prepared beside the destination check and paid over their fixed amount', async () => {
    test.setTimeout(900_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: nothing is prepared beside the check');
    if (!(await scanPaysOn())) return sparkStartsWithoutLightning({ beside: true });
    const page = a.page;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(page, 10_000);
    const sendsBefore = (await sparkSends(a.accountId)).length;

    /** Scans the code with its check held: wallet-api holds the payment meanwhile, and the offer comes with the check. */
    const payBesideCheck = async (code: string, sats: number, note: string): Promise<void> => {
      const before = (await sparkSends(a.accountId)).length;
      const check = await holdRequests(page, 'POST', DESTINATION);
      await showOnCamera(code);
      await scan(page);
      await expect.poll(check.held, { timeout: 90_000 }).toBe(1);
      await expect.poll(async () => (await sparkSendsSince(a.accountId, before)).length, { timeout: 60_000 }).toBe(1);
      await expect(page.getByTestId(/^passkey-spark-send-(payment|confirm)$/)).toHaveCount(0);
      await check.release();
      expect((await readSparkOffer(page)).amount).toBe(sats);
      await expect(page.getByTestId(note)).toBeVisible();
      expect((await confirmOffer(page)).outcome).toBe('published');
      await backToDesk(page);
    };

    // The amount of the invoice is paid, and the page says that the code names another one.
    const own = await invoiceOfR(1_250, 'bip21 without an address');
    await payBesideCheck(`bitcoin:?amount=0.00001&lightning=${own.invoice}`, 1_250, 'passkey-spark-send-amount-other');
    await expectReceivePaid(own.receive);
    await leaveReceive(r.page);

    // An invoice without an amount and a Spark address: the amount of the code is paid.
    const none = await createSparkInvoice(r.page, undefined, 'sats', 'bip21 amount of the code');
    const fromCode = 'passkey-spark-send-amount-from-code';
    await payBesideCheck(`bitcoin:?amount=0.0000135&lightning=${none.invoice}`, 1_350, fromCode);
    await expectReceivePaid(none.receive);
    await leaveReceive(r.page);
    const spark = await scanPaysOn({ network: 'Spark' });
    if (spark) {
      const sparkAddress = await openSparkAddress(r.page);
      await leaveReceive(r.page);
      await payBesideCheck(`bitcoin:?amount=0.0000155&lightning=${sparkAddress}`, 1_550, fromCode);
    }

    const sends = await sparkSendsSince(a.accountId, sendsBefore);
    expect(sends.map((send) => [send.status, send.amount_sat])).toEqual([
      ['published', '1250'],
      ['published', '1350'],
      ...(spark ? [['published', '1550']] : []),
    ]);
  });

  test('17. a password wallet: an invoice with an amount left while it is prepared is closed unsigned, scanned again it is paid with the passkey', async () => {
    test.setTimeout(600_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: nothing is prepared before Continue');
    // Both positions are recorded before either ends the case.
    const app = followSwitch('passwordWallet');
    const signal = (await sparkConfig()).features?.passwordWallet;
    const walletApi = signal === true;
    test
      .info()
      .annotations.push({ type: 'switch', description: `wallet-api:passwordWallet=${walletApi ? 'on' : 'off'}` });
    // A passkey without PRF: the personal password opens the seed, the passkey confirms the payments.
    const { context, page } = await sparkPage(browser);
    extra.push(context);
    const device = await installPrfAuthenticator(page, { prf: false });
    await openSparkWallet(page);
    if (!app || !walletApi) {
      const name = 'Lightning password wallet off';
      // wallet-api refuses its seed route as switched off only where it names the feature and has it off.
      await expectNoPasswordWallet(page, device, name, signal !== false, SPARK_ENV, WALLET_API_DEV_URL);
      return;
    }
    if (!(await scanPaysOn())) return;
    await registerPasswordWallet(page, 'Lightning password wallet', 'correct horse battery');
    await expect(page.getByTestId('passkey-spark-sats').first()).toBeVisible({ timeout: 120_000 });
    const account = await walletAccountOfCredential(await device.onlyCredentialId(), SPARK_ENV);
    if (!account) throw new Error(`wallet-api ${SPARK_ENV} keeps no account for the password wallet`);
    const accountId = account.wallet_account_id;
    await receiveFromFaucet(page, 10_000);
    const { invoice, receive } = await invoiceOfR(1_650, 'password wallet ahead');

    // Prepared by itself beside the check, and left while the device's reads of the send are held. What the page sends is
    // recorded from here to the end.
    const asks = await featureOn('transactionPasskeyConfirmation');
    const { sent, stop } = recordSent(page);
    const preparation = await holdRequests(page, 'GET', SEND);
    const check = await holdRequests(page, 'POST', DESTINATION);
    await showOnCamera(invoice);
    await scan(page);
    await expect.poll(check.held, { timeout: 90_000 }).toBe(1);
    await expect.poll(async () => (await sparkSends(accountId)).length, { timeout: 60_000 }).toBe(1);
    await check.release();
    await expect(page.getByTestId('passkey-spark-send-payment')).toContainText('1650 sats', { timeout: 90_000 });
    await expect.poll(preparation.held, { timeout: 60_000 }).toBeGreaterThan(0);
    await backToDesk(page);
    await preparation.release();
    await expect
      .poll(async () => (await sparkSends(accountId)).map((send) => send.status), { timeout: 60_000 })
      .toEqual(['refused']);

    // Scanned again: the offer comes without Continue, and the passkey confirms it where wallet-api asks for it.
    const assertions = async (): Promise<number> => (await device.passkeys())[0].signCount;
    const before = await assertions();
    await showOnCamera(invoice);
    await scan(page);
    expect((await readSparkOffer(page)).amount).toBe(1_650);
    expect(await assertions()).toBe(before);
    expect((await confirmOffer(page)).outcome).toBe('published');
    stop();
    if (!asks) expect(sent.filter(({ path }) => CONFIRM_BEGIN.test(path) || CONFIRM.test(path))).toEqual([]);
    expect((await assertions()) - before).toBe(asks ? 1 : 0);
    await expectReceivePaid(receive);
    await leaveReceive(r.page);
    const sends = await sparkSends(accountId);
    expect(sends.map((send) => send.status)).toEqual(['refused', 'published']);
    expect([sends[0].signed_at, sends[0].published_at]).toEqual([null, null]);
  });

  test('18. wallet-api withdraws only Lightning while the destination check is open: the prepared payment is closed unsigned, and Lightning back starts no second one', async () => {
    test.setTimeout(600_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: nothing is prepared beside the check');
    if (!(await scanPaysOn())) return;
    // Without the network Spark this would withdraw the whole of Lightning, not one network of it.
    if (!(await scanPaysOn({ network: 'Spark' }))) return;
    const { page } = a;
    const { invoice } = await invoiceOfR(1_750, 'Lightning withdrawn');
    const changed = await configChangesBesideCheck(invoice, (config) => ({
      ...config,
      networks: { ...(config.networks as Record<string, unknown>), Lightning: false },
    }));
    if (!changed) return leaveReceive(r.page);
    await changed.releaseCheck();
    await expect(page.getByTestId('passkey-spark-destination-unavailable')).toBeVisible({ timeout: 90_000 });

    // Lightning is offered again: the scan had its one start, so the page offers Continue and creates nothing.
    await changed.restoreConfig();
    const entry = page.getByTestId('passkey-spark-send-entry');
    await expect(entry.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled({ timeout: 90_000 });
    await page.waitForTimeout(5_000);
    expect(await changed.sendStatuses()).toEqual(['refused']);
    await backToDesk(page);
    await leaveReceive(r.page);
  });

  test('19. wallet-api switches the destination check off while it is open: the prepared payment is closed unsigned, and the late answer opens nothing; on again, the same code is paid', async () => {
    test.setTimeout(600_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: nothing is prepared beside the check');
    if (!(await scanPaysOn())) return;
    const { page } = a;
    const { invoice, receive } = await invoiceOfR(1_850, 'check switched off');
    const since = a.requests.length;
    const changed = await configChangesBesideCheck(invoice, (config) => ({
      ...config,
      features: { ...(config.features as Record<string, unknown>), destinationCheck: false },
    }));
    if (!changed) return leaveReceive(r.page);
    const camera = page.getByTestId('passkey-send-scan');
    await expect(page.getByTestId('passkey-send-checking')).toHaveCount(0, { timeout: 60_000 });
    await expect(camera).toBeVisible({ timeout: 60_000 });
    // The code is still in front of it; without the check the page takes Bitcoin recipients only.
    const invalid = page.getByTestId('passkey-send-recipient-invalid');
    await expect(invalid).toBeVisible({ timeout: 60_000 });

    // wallet-api answers the check after all, and its answer names what was scanned.
    await changed.releaseCheck();
    await expect.poll(() => statuses(a.requests, since, DESTINATION), { timeout: 60_000 }).toEqual([200]);
    await page.waitForTimeout(5_000);
    await expect(camera).toBeVisible();
    await expect(
      page.getByTestId(/^passkey-spark-(send-.*|destination-unavailable)$|^passkey-send-(amount|destination-error)$/),
    ).toHaveCount(0);
    expect(await changed.sendStatuses()).toEqual(['refused']);

    // The check is on again: the camera, which never closed, takes the code it refused meanwhile, and it is paid.
    await changed.restoreConfig();
    expect((await readSparkOffer(page)).amount).toBe(1_850);
    await expect(invalid).toHaveCount(0);
    expect((await confirmOffer(page)).outcome).toBe('published');
    await expectReceivePaid(receive);
    await leaveReceive(r.page);
    await backToDesk(page);
    expect(await changed.sendStatuses()).toEqual(['refused', 'published']);
  });

  test('20. an invoice with an amount pasted or entered is prepared beside the destination check, and closed unsigned when it is left', async () => {
    test.setTimeout(600_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: nothing is prepared beside the check');
    if (!(await scanPaysOn({ give: pasteCode }))) {
      await scanPaysOn({ give: enterCode });
      return;
    }
    const { page, accountId } = a;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(page, 10_000);
    const { invoice } = await invoiceOfR(1_950, 'pasted and entered');
    for (const give of [pasteCode, enterCode]) {
      const before = (await sparkSends(accountId)).length;
      const sendStatuses = async (): Promise<string[]> =>
        (await sparkSendsSince(accountId, before)).map((send) => send.status);
      const check = await holdRequests(page, 'POST', DESTINATION);
      await give(page, invoice);
      await expect.poll(check.held, { timeout: 90_000 }).toBe(1);
      await expect.poll(sendStatuses, { timeout: 60_000 }).toEqual(['prepared']);
      await expect(page.getByTestId(/^passkey-spark-send-(payment|confirm)$/)).toHaveCount(0);
      await check.release();
      expect((await readSparkOffer(page)).amount).toBe(1_950);
      await backToDesk(page);
      await expect.poll(sendStatuses, { timeout: 60_000 }).toEqual(['refused']);
      const [left] = await sparkSendsSince(accountId, before);
      expect([left.signed_at, left.published_at]).toEqual([null, null]);
    }
    await leaveReceive(r.page);
  });
});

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
