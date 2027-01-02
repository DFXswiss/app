/**
 * Lightning and Spark of the passkey wallet, run on the DEV pair of the harness, whose sync service runs wallet-api's
 * Spark simulator (`wallet-sync-dev`, compose.yml, the test-only entrypoint `sync-hermetic` of wallet-api's build target
 * `e2e`; e2e-stack/README.md, "Spark in DEV"): the DEV build of the app on http://localhost:3003, front-api-dev,
 * wallet-api in DEV with its own database and its sync service. Nothing leaves the sandbox network; the simulator's
 * money is play money in its own ledger.
 *
 * Spark is on exactly when wallet-api's config has the spark family on: the app has no switch of its own for it. Every
 * case reads wallet-api in DEV first and follows what it finds: without the spark family only the off positions below
 * run; the cases that scan a code to pay need wallet-api's destination check (`features.destinationCheck`), as the send
 * page otherwise takes Bitcoin recipients only; the case of a Lightning address and an LNURL-pay needs its LNURL lookup
 * (`walletLookups.lnurl`), without which its destination check refuses such a code; the passkey confirmation needs
 * `transactionPasskeyConfirmation` and the e-mail account `emailPasswordLogin`. While one of them is off, cases 1,
 * 3 to 6 and 8 to 10 are skipped with that reason, while case 7 runs in both positions of the lookup
 * (it refuses its codes while it is off and pays them while it is on) and case 8 in both positions of `openCryptoPay`. Cases 2, 7 and 11 to 17 never skip for a
 * switch: while the spark family, the destination check or the network Lightning is off, cases 11 to 15 and 17 prove that a
 * scanned invoice is refused, case 16 a pasted and an entered one, case 7, also while the LNURL lookup is off, a Lightning address and an LNURL-pay, and all
 * that no Lightning payment starts. While only the network Spark is off, cases 2 and 14 prove the same for a Spark
 * address in place of paying it. While only the network Lightning is off, cases 2 and 14 also prove that wallet-api
 * takes the payment to a Spark address; it ends unsigned for want of money, because the faucet, which pays only
 * invoices, can bring the payer none. The spark family counts as off while wallet-api offers neither network, as in the
 * app. Case 2 proves that a BIP-21 code with an address goes on-chain only while the destination check is off; with only
 * the spark family or the network Lightning off it accepts the amount screen or a refusal. While the account of case 13
 * or 15 is off, that case scans nothing and proves only that this build offers no such account. Only the pinned wallet
 * package skips one of them: it can cancel (`CANCEL_SEND` below), so case 12 is skipped and cases 11 and 13 to 16 run.
 * Case 18 needs the spark family and runs in both positions of `sparkRefresh`. Cases 19 and 20 need the spark family and
 * the network Lightning, whose invoices bring their payments, and are skipped without one of them.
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
 * 11. an invoice with an amount is prepared by itself after the answer of its destination check, not before; left while
 *    it is prepared, its send is closed unsigned; so is one that failed and was started again with Try again, and left in
 *    the same moment that one is never created; left at the offer and scanned again while that close is still on its way,
 *    the same invoice is paid; a payment whose close never arrived is what the next scan of its invoice goes on with: left
 *    at its offer it is closed unsigned, and the scan after that pays the invoice by a new send; skipped while the app's
 *    pinned wallet package cannot cancel (`CANCEL_SEND` below);
 * 12. the position without `cancelSend`: such an invoice waits for Continue, and nothing is created before it; skipped
 *    once the pinned package can cancel;
 * 13. case 11 for a password session: an e-mail account leaves while the payment is prepared, scans the same invoice
 *    again and pays, with its wallet password where `transactionPasskeyConfirmation` is on, else by the click alone
 *    (no `confirm/begin`, one `confirm` with an empty body, as in case 15); skipped as 11. While
 *    `passwordWallet` of the app or `emailPasswordLogin` of wallet-api is off it proves instead that the sign-in offers no
 *    e-mail account;
 * 14. BIP-21 codes without a Bitcoin address are prepared by themselves as well: an invoice with its own amount (paid,
 *    not the amount of the code), an invoice without one and a Spark address (both over the amount of the code); skipped
 *    as 11;
 * 15. case 11 for a password wallet, whose passkey has no PRF: left while it is prepared, scanned again and paid,
 *    confirmed with that passkey where `transactionPasskeyConfirmation` is on; skipped as 11. While `passwordWallet` is
 *    off in the app or in wallet-api it proves instead that a passkey without PRF holds no wallet on this build;
 * 16. case 11's start for an invoice pasted from the clipboard and one entered by hand: prepared after the answer of the
 *    held check, not before, and closed unsigned when it is left; skipped as 11;
 * 17. the steady payment screen of a scanned invoice of R: while it is prepared the receiver and the amount of the
 *    invoice stand as values with fee and total as grey bars, the progress and no confirm button and, after about
 *    ten seconds, that it takes longer and nothing was sent; after the yes the confirmed total and fee stay without a
 *    grey bar while the signature is on its way, never saying nothing was sent; the end says Payment sent with the
 *    amount and no grey bar, and wallet-api stored the send as published over that amount. The real answers of the
 *    prepared send and of the signature reach the page only after the visitor waited;
 * 18. a payment that shows on the open desk without a visitor's action, then Settings › Help › Reload data. Where
 *    wallet-api offers the comparison with the Spark network (its constant `sparkRefresh`), a first reload ends the
 *    comparison under way, so the next one orders a comparison of its own (202, joined to none) and says Data reloaded
 *    once that has ended; and where its live events reach the wallet too, the page runs none of the desk's timed reads
 *    while the payment arrives, so only an event can show it (of the kind `portfolio` where the desk has the asset
 *    list). Against a wallet-api without the constant a timed read may show the payment, the reload says Data reloaded after it read what is stored, and the wallet never asks for a
 *    comparison. The case runs in both positions;
 * 19. "Show more" of the Lightning payments, clicked while the list is being read: the button says "Loading…" at once and
 *    the next page is asked for once that read ended. Before that page answers, a new invoice starts another read, which
 *    overtakes it: the page is asked for again and then shows. The wallet holds 21 payments of the faucet, one more than
 *    the first page, and is opened anew with them, so that its session knows the first page only; the reads are real ones, which only go on to wallet-api later. The desk lists the Lightning payments by
 *    themselves only without the merged history, so the load of that history does not get through on this page;
 * 20. the same for a password session, an e-mail account; while `passwordWallet` or `emailPasswordLogin` is off, the case
 *    ends with the proof that the build offers no such account.
 *
 * Not here, each for its reason (docs/test-architecture.md, the reality declaration of this file):
 * - a DFX payment link paid over Lightning: passkey-open-crypto-pay.spec.ts, once the DFX API of the harness offers it;
 * - a third-party server whose CORS refuses the device's request: the harness runs no third-party server, and Chromium
 *   applies no CORS check to the answer of the browser's stand-in;
 * - real Spark leaves, leaf swaps, the cryptographic check of the device's transfer signature, a real Lightning
 *   network, a real passkey provider, and mainnet: the simulator stands in for all of them.
 */

import type { Browser, Locator, Page, Request, Response, Route } from '@playwright/test';
import jsQR from 'jsqr';
import { expect, isolateFromExternalHosts, test } from './fixtures';
import { btc, BUSINESS_HISTORY_SWITCH, followAppSwitch, historyRegion } from './fixtures/business-history';
import { allowHostedNames, HOSTED, pageApiFetch } from './fixtures/hosted-wallet';
import { expectLightningAddressPage, recordOpenedUris, recordRequestsTo } from './fixtures/lightning-address-page';
import {
  chooseDeskAction,
  expectDesk,
  glassOn,
  installPrfAuthenticator,
  loginWallet,
  openManualRecipient,
  openSendForm,
  openSettingsGroup,
  registerPasswordWallet,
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
  settledSparkBalance,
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
import { emailLoginOn, expectNoEmailLogin, USE_EMAIL } from './fixtures/email-login';
import { followSwitch, followWalletApiFeature } from './fixtures/follow-switch';
import { expectNoPasswordWallet } from './fixtures/password-wallet';
import { lnurlEncode, MERCHANT_HOST, mainnetInvoice, standInLnurlServer } from './fixtures/third-party';
import { walletAccountOfCredential, walletApiFeature, walletApiFeatures } from './fixtures/wallet-api';

test.use({ launchOptions: { args: sparkBrowserArgs() } });

// The DEV build is a mainnet build, whose destination check refuses the harness's regtest addresses: a valid
// mainnet address, which nothing here pays.
const MAINNET_ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';

/** wallet-api in DEV itself, past front-api (compose.tests.yml), as fixtures/wallet-api.ts names it. */
const WALLET_API_DEV_URL = process.env.E2E_WALLET_API_DEV_URL ?? 'http://wallet-api-dev:3000';

// Whether the `@dfx.swiss/react` the app pins has `cancelSend` (DFXswiss/packages#441): 2.0.0-beta.22 has it. It is never
// read from the screen: with the wrong value case 12 fails, or cases 11 and 13 to 16.
const CANCEL_SEND: boolean = true;

// The cases that prove what a scan does while the spark family, the destination check or a network is off (scanPaysOn);
// the others are skipped without the spark family.
const PROVES_OFF = /^(2|7|1[1-7])\. /;

/** A Spark address of mainnet (src/__tests__/passkey-scanned-destination.test.ts), which nothing here pays. */
const SPARK_ADDRESS = 'spark1pgss9wdyrkavuyyv32hv5zyqqjp8d5zsrj4z2s8c5uzf6x9lg6t6qn8gdpffdh';

const SIGNATURE = /^\/v1\/wallet\/spark\/send\/[^/]+\/signature$/;
const CONFIRM = /^\/v1\/wallet\/spark\/send\/[^/]+\/confirm$/;
const CONFIRM_BEGIN = /^\/v1\/wallet\/spark\/send\/[^/]+\/confirm\/begin$/;
const REFRESH = /^\/v1\/wallet\/spark\/refresh$/;
const DESTINATION = /^\/v1\/wallet\/destination$/;
const CREATE = /^\/v1\/wallet\/spark\/send$/;
const SEND = /^\/v1\/wallet\/spark\/send\/[^/]+$/;
const REFUSAL = /^\/v1\/wallet\/spark\/send\/[^/]+\/refusal$/;

/**
 * Holds the `method` requests of `page` to the DEV build's API host whose path matches `path`, with `which` only those
 * whose query it takes, until `release` lets them go on to wallet-api unchanged.
 */
async function holdRequests(
  page: Page,
  method: string,
  path: RegExp,
  which: (query: URLSearchParams) => boolean = () => true,
): Promise<{ held: () => number; release: () => Promise<void> }> {
  let held = 0;
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const matches = (url: URL): boolean =>
    url.hostname === HOSTED[SPARK_ENV].apiHost && path.test(url.pathname) && which(url.searchParams);
  const hold = async (route: Route): Promise<void> => {
    if (route.request().method() === method) {
      held += 1;
      await gate;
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

/** A request as the page sent it; `body` is its text, null without one. */
type SentRequest = { host: string; method: string; path: string; body: string | null };

/** Records what `page` sends to the DEV build's API host and the merchant from now on until `stop`, answered or not. */
function recordSent(page: Page): { sent: SentRequest[]; stop: () => void } {
  const sent: SentRequest[] = [];
  const record = (request: Request): void => {
    const url = new URL(request.url());
    if ([HOSTED[SPARK_ENV].apiHost, MERCHANT_HOST].includes(url.hostname)) {
      sent.push({ host: url.hostname, method: request.method(), path: url.pathname, body: request.postData() });
    }
  };
  page.on('request', record);
  return { sent, stop: () => page.off('request', record) };
}

/**
 * While wallet-api's `transactionPasskeyConfirmation` is off, the click alone confirms: no confirmation is begun, and
 * wallet-api gets the yes once, with an empty body.
 */
function expectConfirmedByClick(sent: SentRequest[]): void {
  expect(sent.filter(({ path }) => CONFIRM_BEGIN.test(path))).toEqual([]);
  expect(sent.filter(({ path }) => CONFIRM.test(path)).map(({ method, body }) => [method, body])).toEqual([
    ['POST', '{}'],
  ]);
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

/** Skips the case while wallet-api in DEV has the network Lightning off: it issues no invoice. Records the position. */
async function followLightningNetwork(): Promise<void> {
  const on = (await sparkConfig()).networks?.Lightning === true;
  test.info().annotations.push({ type: 'switch', description: `wallet-api:networks.Lightning=${on ? 'on' : 'off'}` });
  test.skip(!on, `wallet-api in ${SPARK_ENV} has the network Lightning off: there is no invoice to get payments by`);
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
   * LNURL lookup as well, and a Lightning address and an LNURL-pay are refused, their server and the lookup never asked.
   * `give` hands the code to the page, by the camera unless the case names another way. Without the spark family the wallet is a new one, else A.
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
      .or(page.getByTestId(/^passkey-send-address-(error|note)$/).filter({ hasText: /\S/ }));
    const amount = sendAmountStep(page);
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
   * off, a payment of A to the Spark address of R still starts: by itself from a BIP-21 code with an amount
   * (`amountInCode`), else from the plain address on Continue. The faucet pays only an invoice, and wallet-api issues none
   * then, so A has no money and no offer can come. The proof is wallet-api's one row: the scanned address and amount,
   * taken by the sync service, which ends it for want of money and nothing else, never signed.
   */
  async function sparkStartsWithoutLightning({ amountInCode }: { amountInCode: boolean }): Promise<void> {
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
    const unpaid = [[address, amountInCode ? '1550' : '1500', 'failed', 'insufficient-funds', null]];
    if (amountInCode) {
      await scanCode(page, `bitcoin:?amount=0.0000155&lightning=${address}`);
      await expect.poll(rows, { timeout: 90_000 }).toEqual(unpaid);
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

  /**
   * Opens Send with nothing in front of the camera and pastes `text` from the browser's clipboard: on the camera page, in
   * the glass design in the form with the address.
   */
  async function pasteCode(page: Page, text: string): Promise<void> {
    await page
      .context()
      .grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(await sparkOrigin()).origin });
    clearCamera();
    if (glassOn()) await openSendForm(page);
    else await scan(page);
    await page.evaluate((copied) => navigator.clipboard.writeText(copied), text);
    await page.getByRole('button', { name: 'Paste', exact: true }).click();
  }

  /**
   * The same with `text` typed into the field of Enter; one the field itself refuses cannot be continued. In the glass
   * design it is typed into the field of the form, which takes it over with Enter.
   */
  async function enterCode(page: Page, text: string): Promise<void> {
    clearCamera();
    if (glassOn()) {
      const field = (await openSendForm(page)).getByRole('textbox', { name: /^(Bitcoin address|Address or invoice)$/ });
      await field.fill(text);
      await field.press('Enter');
      return;
    }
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
    await page.getByRole('button', { name: 'Create a new wallet' }).last().click();
    await page.getByLabel('E-mail address').fill(`spark-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByLabel('Wallet name').fill(name);
    const registered = page.waitForResponse((response) => response.url().endsWith('/v1/wallet/email/register'));
    await page.getByRole('button', { name: 'Create wallet' }).click();
    const { accountId } = (await (await registered).json()) as { accountId: string };
    await expectDesk(page);
    await expect(sparkBalanceShown(page)).toBeVisible({ timeout: 120_000 });
    return { page, accountId, password, requests };
  }

  /**
   * The confirming click asks the wallet password; the device checks it and signs the challenge bound to the send.
   * `prompted` runs while the prompt is open.
   */
  async function confirmWithPassword(page: Page, password: string, prompted?: () => Promise<void>): Promise<void> {
    await page
      .getByTestId(/^passkey-spark-(send|merchant)-confirm$/)
      .getByRole('button', { name: 'Confirm and send', exact: true })
      .click();
    const prompt = page.getByRole('dialog', { name: 'Confirm the payment' });
    await expect(prompt).toBeVisible({ timeout: 30_000 });
    await prompted?.();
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
    r = await newSparkWallet(browser, 'Lightning R', true);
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
    if (!(await scanPaysOn({ onChain: true }))) return sparkStartsWithoutLightning({ amountInCode: false });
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
    // its balance with a live event, and every 15 seconds while the stream is down or wallet-api sends no such event, so
    // both first show the two payments above, and only the desk shows it: A leaves the send page before its balance is
    // read.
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
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(amounts.length);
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
    const { page, accountId, password, requests } = await newEmailWallet('Lightning e-mail');
    await receiveFromFaucet({ page, accountId }, 10_000);

    const invoice = await invoiceOfR(1_000, 'e-mail account');
    const since = requests.length;
    await showOnCamera(invoice.invoice);
    await scan(page);
    const offer = await scannedOffer(page);
    await confirmWithPassword(page, password, async () => {
      // Behind the prompt the confirmed total stays without a grey bar, the progress names the password step in the words
      // of the password, and no confirm button is shown.
      const payment = page.getByTestId('passkey-spark-send-payment');
      await expect(payment.getByTestId('passkey-spark-payment-total')).toHaveText(`${offer.total} sats`);
      await expect(payment.getByTestId('passkey-spark-unknown')).toHaveCount(0);
      await expect(page.getByTestId('passkey-spark-send-verifying')).toContainText(
        'Enter the password of your wallet to confirm this payment.',
      );
      await expect(page.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    });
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
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    if (!(await scanPaysOn({ lnurl: true }))) return;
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

    // Left at the offer: wallet-api closes the prepared payment unsigned. With cancelSend by the browser's back, which
    // declines nothing itself; without it only the Back of the offer closes a payment.
    await showOnCamera(lnurlEncode(`https://${MERCHANT_HOST}/lnurlp/plain`));
    await scan(page);
    expect((await scannedOffer(page, 2_100)).amount).toBe(2_100);
    clearCamera();
    if (CANCEL_SEND) {
      // Behind the camera page stands the desk, in the glass design the selection of Send before it.
      await page.goBack();
      await expect(page.getByTestId(/^passkey-spark-(send|merchant)-confirm$/)).toHaveCount(0);
      await backToDesk(page);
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
      expect(end.text).toContain(
        'There is nothing to pay for this payment link right now. Please ask the receiver for a new one.',
      );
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

  test('11. an invoice with an amount left before the confirmation is closed unsigned, and the same invoice scanned again is paid', async () => {
    test.setTimeout(600_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: case 12 checks this position');
    if (!(await scanPaysOn())) return;
    const page = a.page;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(a, 10_000);
    const sendsBefore = (await sparkSends(a.accountId)).length;
    const { invoice, receive } = await invoiceOfR(1_700, 'left and scanned again');

    // The answer of the destination check starts the preparation, without Continue: while the check is held nothing is
    // created or shown. The device's reads of the send are held too, so it is still being prepared for the wallet when
    // the view is left; once they go on, the device closes it unsigned.
    const payment = page.getByTestId('passkey-spark-send-payment');
    const offer = page.getByTestId('passkey-spark-send-confirm');
    const preparation = await holdRequests(page, 'GET', SEND);
    const check = await holdRequests(page, 'POST', DESTINATION);
    await showOnCamera(invoice);
    await scan(page);
    await expect.poll(check.held, { timeout: 90_000 }).toBe(1);
    await page.waitForTimeout(5_000);
    expect(await sparkSendsSince(a.accountId, sendsBefore)).toHaveLength(0);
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
    // its way: the new scan is prepared by itself, and is paid by a send of its own once the close arrived.
    await showOnCamera(invoice);
    await scan(page);
    expect((await readSparkOffer(page)).amount).toBe(1_700);
    const close = await holdRequests(page, 'POST', REFUSAL);
    await offer.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(payment).toBeVisible({ timeout: 90_000 });
    await expect.poll(close.held, { timeout: 60_000 }).toBe(1);
    await expect
      .poll(async () => (await sparkSendsSince(a.accountId, sendsBefore)).map((send) => send.status), {
        timeout: 60_000,
      })
      .toEqual(['refused', 'refused', 'prepared']);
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

    // A cancelled payment whose close never arrives (the device asks three times) stays open. The next scan of its invoice
    // goes on with it, and leaving that offer closes it unsigned like any other; the scan after that gets a new payment.
    const stored = await invoiceOfR(1_750, 'stored before the scan');
    const older = async (): Promise<(string | null)[][]> =>
      (await sparkSendsSince(a.accountId, sendsBefore + 4)).map((send) => [send.id, send.status, send.signed_at]);
    const isRefusal = (url: URL): boolean => url.hostname === HOSTED[SPARK_ENV].apiHost && REFUSAL.test(url.pathname);
    let dropped = 0;
    const drop = (route: Route): Promise<void> => {
      if (route.request().method() !== 'POST') return route.fallback();
      dropped += 1;
      return route.abort('connectionfailed');
    };
    await page.route(isRefusal, drop);
    await showOnCamera(stored.invoice);
    await scan(page);
    expect((await readSparkOffer(page)).amount).toBe(1_750);
    const [[olderId]] = await older();
    clearCamera();
    await offer.getByRole('button', { name: 'Back', exact: true }).click();
    await expect.poll(() => dropped, { timeout: 60_000 }).toBe(3);
    await backToDesk(page);
    await page.unroute(isRefusal, drop);
    await showOnCamera(stored.invoice);
    await scan(page);
    expect((await readSparkOffer(page)).amount).toBe(1_750);
    expect(await older()).toEqual([[olderId, 'prepared', null]]);
    clearCamera();
    await offer.getByRole('button', { name: 'Back', exact: true }).click();
    await expect.poll(older, { timeout: 60_000 }).toEqual([[olderId, 'refused', null]]);
    await backToDesk(page);
    await showOnCamera(stored.invoice);
    await scan(page);
    expect((await readSparkOffer(page)).amount).toBe(1_750);
    expect((await confirmOffer(page)).outcome).toBe('published');
    await expectReceivePaid(stored.receive);
    await leaveReceive(r.page);
    await backToDesk(page);
    const [first, second, ...more] = await older();
    expect(first).toEqual([olderId, 'refused', null]);
    expect(second[0]).not.toBe(olderId);
    expect(second[1]).toBe('published');
    expect(more).toEqual([]);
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

  test('13. an e-mail account: an invoice with an amount left while it is prepared is closed unsigned, scanned again it is paid with the password', async () => {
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
    const { page, accountId, password, requests } = await newEmailWallet('Lightning e-mail scan');
    await receiveFromFaucet({ page, accountId }, 10_000);
    const { invoice, receive } = await invoiceOfR(1_900, 'e-mail account scan');

    // Prepared by itself, and left while the device's reads of the send are held. What the page sends is recorded from
    // here to the end.
    const { sent, stop } = recordSent(page);
    const preparation = await holdRequests(page, 'GET', SEND);
    await showOnCamera(invoice);
    await scan(page);
    await expect(page.getByTestId('passkey-spark-send-payment')).toContainText('1900 sats', { timeout: 90_000 });
    await expect.poll(preparation.held, { timeout: 60_000 }).toBeGreaterThan(0);
    await backToDesk(page);
    await preparation.release();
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
    if (!asks) expectConfirmedByClick(sent);
    await expect(page.getByRole('dialog', { name: 'Confirm the payment' })).toHaveCount(0);
    expect(statuses(requests, since, CONFIRM).filter((status) => status < 300)).toHaveLength(1);
    await expectReceivePaid(receive);
    await leaveReceive(r.page);
    const sends = await sparkSends(accountId);
    expect(sends.map((send) => send.status)).toEqual(['refused', 'published']);
    expect([sends[0].signed_at, sends[0].published_at]).toEqual([null, null]);
  });

  test('14. BIP-21 codes without a Bitcoin address are prepared without Continue and paid over their fixed amount', async () => {
    test.setTimeout(900_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: nothing is prepared before Continue');
    if (!(await scanPaysOn())) return sparkStartsWithoutLightning({ amountInCode: true });
    const page = a.page;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(a, 10_000);
    const sendsBefore = (await sparkSends(a.accountId)).length;

    /** Scans the code: the offer over `sats` comes without Continue, with the note on the amount, and is paid. */
    const payCode = async (code: string, sats: number, note: string): Promise<void> => {
      await showOnCamera(code);
      await scan(page);
      expect((await readSparkOffer(page)).amount).toBe(sats);
      await expect(page.getByTestId(note)).toBeVisible();
      expect((await confirmOffer(page)).outcome).toBe('published');
      await backToDesk(page);
    };

    // The amount of the invoice is paid, and the page says that the code names another one.
    const own = await invoiceOfR(1_250, 'bip21 without an address');
    await payCode(`bitcoin:?amount=0.00001&lightning=${own.invoice}`, 1_250, 'passkey-spark-send-amount-other');
    await expectReceivePaid(own.receive);
    await leaveReceive(r.page);

    // An invoice without an amount and a Spark address: the amount of the code is paid.
    const none = await createSparkInvoice(r.page, undefined, 'sats', 'bip21 amount of the code');
    const fromCode = 'passkey-spark-send-amount-from-code';
    await payCode(`bitcoin:?amount=0.0000135&lightning=${none.invoice}`, 1_350, fromCode);
    await expectReceivePaid(none.receive);
    await leaveReceive(r.page);
    const spark = await scanPaysOn({ network: 'Spark' });
    if (spark) {
      const sparkAddress = await openSparkAddress(r.page);
      await leaveReceive(r.page);
      await payCode(`bitcoin:?amount=0.0000155&lightning=${sparkAddress}`, 1_550, fromCode);
    }

    const sends = await sparkSendsSince(a.accountId, sendsBefore);
    expect(sends.map((send) => [send.status, send.amount_sat])).toEqual([
      ['published', '1250'],
      ['published', '1350'],
      ...(spark ? [['published', '1550']] : []),
    ]);
  });

  test('15. a password wallet: an invoice with an amount left while it is prepared is closed unsigned, scanned again it is paid with the passkey', async () => {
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
    await expect(sparkBalanceShown(page)).toBeVisible({ timeout: 120_000 });
    const account = await walletAccountOfCredential(await device.onlyCredentialId(), SPARK_ENV);
    if (!account) throw new Error(`wallet-api ${SPARK_ENV} keeps no account for the password wallet`);
    const accountId = account.wallet_account_id;
    await receiveFromFaucet({ page, accountId }, 10_000);
    const { invoice, receive } = await invoiceOfR(1_650, 'password wallet scan');

    // Prepared by itself, and left while the device's reads of the send are held. What the page sends is recorded from
    // here to the end.
    const asks = await featureOn('transactionPasskeyConfirmation');
    const { sent, stop } = recordSent(page);
    const preparation = await holdRequests(page, 'GET', SEND);
    await showOnCamera(invoice);
    await scan(page);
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
    if (!asks) expectConfirmedByClick(sent);
    expect((await assertions()) - before).toBe(asks ? 1 : 0);
    await expectReceivePaid(receive);
    await leaveReceive(r.page);
    const sends = await sparkSends(accountId);
    expect(sends.map((send) => send.status)).toEqual(['refused', 'published']);
    expect([sends[0].signed_at, sends[0].published_at]).toEqual([null, null]);
  });

  test('16. an invoice with an amount pasted or entered is prepared after the destination check without Continue, and closed unsigned when it is left', async () => {
    test.setTimeout(600_000);
    test.info().annotations.push({ type: 'switch', description: `app:cancelSend=${CANCEL_SEND ? 'on' : 'off'}` });
    test.skip(!CANCEL_SEND, 'the pinned @dfx.swiss/react has no cancelSend: nothing is prepared before Continue');
    if (!(await scanPaysOn({ give: pasteCode }))) {
      await scanPaysOn({ give: enterCode });
      return;
    }
    const { page, accountId } = a;
    if ((await sparkBalance(page)) < 10_000) await receiveFromFaucet(a, 10_000);
    const { invoice } = await invoiceOfR(1_950, 'pasted and entered');
    for (const give of [pasteCode, enterCode]) {
      const before = (await sparkSends(accountId)).length;
      // While the check is held the page asks wallet-api for no payment and shows none.
      const { sent, stop } = recordSent(page);
      const check = await holdRequests(page, 'POST', DESTINATION);
      await give(page, invoice);
      await expect.poll(check.held, { timeout: 90_000 }).toBe(1);
      await page.waitForTimeout(5_000);
      stop();
      expect(sent.filter(({ method, path }) => method === 'POST' && CREATE.test(path))).toEqual([]);
      expect(await sparkSendsSince(accountId, before)).toHaveLength(0);
      await expect(page.getByTestId(/^passkey-spark-send-(payment|confirm)$/)).toHaveCount(0);
      await check.release();
      expect((await readSparkOffer(page)).amount).toBe(1_950);
      await backToDesk(page);
      await expect
        .poll(async () => (await sparkSendsSince(accountId, before)).map((send) => send.status), { timeout: 60_000 })
        .toEqual(['refused']);
      const [left] = await sparkSendsSince(accountId, before);
      expect([left.signed_at, left.published_at]).toEqual([null, null]);
    }
    await leaveReceive(r.page);
  });

  test('17. the steady payment screen: the facts known in each stage up to Payment sent, the progress and no confirm button while it waits', async () => {
    test.setTimeout(600_000);
    if (!(await scanPaysOn())) return;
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
    // With cancelSend the scanned invoice is prepared by itself; without it the invoice opens its entry step and
    // Continue starts the prepared send, as in scannedOffer.
    if (!CANCEL_SEND) {
      const entry = page.getByTestId('passkey-spark-send-entry');
      await expect(entry).toBeVisible({ timeout: 90_000 });
      await entry.getByRole('button', { name: 'Continue', exact: true }).click();
    }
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

  test('18. a payment shows by itself on the open desk, and Reload data compares the wallet with the Spark network where wallet-api offers that', async () => {
    test.setTimeout(600_000);
    const page = a.page;
    // A wallet-api without the route does not name the constant.
    const features = await walletApiFeatures(SPARK_ENV);
    const compares = followWalletApiFeature(features, 'sparkRefresh', { absentIsOff: true });
    const appLive = followAppSwitch('walletLiveUpdates');
    const apiLive = followWalletApiFeature(features, 'liveUpdates');
    const byEvents = compares && appLive && apiLive;

    // The desk may still show the balance from before the send of the case before, which only a later read brings (see
    // case 2): the start value is the balance wallet-api stored after that send, once the desk shows it.
    const before = await settledSparkBalance(a);
    const timedReads = byEvents ? await dropTimedReads(page) : undefined;
    await receiveFromFaucet(a, 1_900);
    // wallet-api has stored the payment by now; the row of Bitcoin follows its portfolio, which its job computes when the
    // Spark wallet changes and every 30 s. With the events nothing else is left that could show it on the page, so the
    // time is far below the age at which wallet-api ends a stream, whose successor would read everything again.
    await expectSparkBalance(page, before + 1_900, byEvents ? 90_000 : undefined);
    // A read that fails is repeated by a timer, which could show the payment as well: none failed.
    if (timedReads) expect(await timedReads.restore(), 'the reads of the Spark wallet that failed').toEqual([]);

    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const reload = settings.getByRole('button', { name: 'Reload data' });
    const reloaded = settings.getByText('Data reloaded.', { exact: true });
    await reload.click();
    // wallet-api ends every comparison after 90 s at the latest; one that failed says so instead.
    await expect(reloaded).toBeVisible({ timeout: 120_000 });
    if (compares) {
      // No comparison runs any more, whoever started it: the next reload has none to share.
      const since = a.requests.length;
      const answered = page.waitForResponse(
        (response) => response.request().method() === 'POST' && REFRESH.test(new URL(response.url()).pathname),
      );
      await reload.click();
      const answer = await answered;
      expect(answer.status()).toBe(202);
      expect(await answer.json()).toMatchObject({ joined: false, refresh: { status: 'running' } });
      // The click took the note of the first reload away: this one is of the second.
      await expect(reloaded).toBeVisible({ timeout: 120_000 });
      expect(statuses(a.requests, since, REFRESH)).toEqual([202]);
    } else {
      // Not when the wallet opened, not with this reload, and not in any case before.
      expect(statuses(a.requests, 0, REFRESH)).toEqual([]);
    }
    await page.keyboard.press('Escape');
    await expectSparkBalance(page, before + 1_900);
  });

  test('19. Show more of the Lightning payments, clicked while the list is being read, loads the next page', async () => {
    test.setTimeout(900_000);
    await keepsShowMoreClick(async (page) => {
      await installPrfAuthenticator(page);
      await openSparkWallet(page);
      await registerWallet(page, 'Lightning pages');
      // The reload keeps the open wallet where the build keeps one; else the passkey opens it again.
      return async () => {
        const login = page.getByRole('button', { name: 'Log in' });
        await page.reload();
        await expect(page.getByRole('button', { name: 'Settings' }).or(login).first()).toBeVisible({ timeout: 60_000 });
        if (await login.isVisible()) await loginWallet(page);
      };
    });
  });

  test('20. the same Show more click for a password session (an e-mail account)', async () => {
    test.setTimeout(900_000);
    await keepsShowMoreClick(async (page) => {
      if (!(await emailLoginOn(page, SPARK_ENV))) return undefined;
      const password = 'correct horse battery';
      const address = `spark-pages-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
      await page.goto(`${await sparkOrigin()}/wallet?lang=en`);
      await page.getByRole('button', { name: USE_EMAIL }).click({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Create a new wallet' }).last().click();
      await page.getByLabel('E-mail address').fill(address);
      await page.getByLabel('Password', { exact: true }).fill(password);
      await page.getByLabel('Confirm password').fill(password);
      await page.getByLabel('Wallet name').fill('Lightning pages e-mail');
      await page.getByRole('button', { name: 'Create wallet' }).click();
      await expectDesk(page);
      // The reload opens the wallet by itself, asks for its password, or, where the build keeps nothing, for both.
      return async () => {
        const unlock = page.getByRole('button', { name: 'Unlock', exact: true });
        const useEmail = page.getByRole('button', { name: USE_EMAIL });
        await page.reload();
        const settings = page.getByRole('button', { name: 'Settings' });
        await expect(settings.or(unlock).or(useEmail).first()).toBeVisible({ timeout: 60_000 });
        if (await unlock.isVisible()) {
          await page.getByLabel('Password', { exact: true }).fill(password);
          await unlock.click();
        } else if (await useEmail.isVisible()) {
          await useEmail.click();
          await page.getByLabel('E-mail address').fill(address);
          await page.getByLabel('Password', { exact: true }).fill(password);
          await page.getByRole('button', { name: 'Log in', exact: true }).last().click();
        }
      };
    });
  });

  /**
   * A click on "Show more" while the wallet reads its Lightning payments is kept: the button says "Loading…" at once, and
   * the next page is asked for once the read ended. A read that starts before this page answers overtakes it; the page is
   * asked for again and shows. `openAccount` opens a new wallet on the page and answers how the page opens that wallet
   * again after a reload; it answers nothing where it proved that the build offers no such account, and the case ends
   * there.
   */
  async function keepsShowMoreClick(
    openAccount: (page: Page) => Promise<(() => Promise<void>) | undefined>,
  ): Promise<void> {
    await followLightningNetwork();
    // The look without glass, which has the form of the faucet's invoices.
    const { context, page } = await sparkPage(browser, true);
    extra.push(context);
    // While the merged history shows, it lists the Lightning payments itself; without it the desk shows their own list.
    await page.route(
      (url) => url.pathname === '/v1/wallet/history',
      (route) => route.abort(),
    );
    // The reads of the next page, counted when they start.
    const PAYMENTS = /^\/v1\/wallet\/spark\/payments$/;
    const isNextPage = (query: URLSearchParams): boolean => query.get('offset') === '20';
    let nextPages = 0;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (PAYMENTS.test(url.pathname) && isNextPage(url.searchParams)) nextPages += 1;
    });
    const reopen = await openAccount(page);
    if (!reopen) return;
    await expect(sparkBalanceShown(page)).toBeVisible({ timeout: 120_000 });
    // One payment more than the first page of 20. The faucet pays every open invoice at the wallet's next sync.
    for (let count = 0; count < 21; count += 1) {
      await createSparkInvoice(page, '100', 'sats', FAUCET);
      await leaveReceive(page);
    }
    // All of them are in: the row of the asset Bitcoin, or the Lightning card on a desk without the asset list.
    const balance = page
      .locator('[data-testid="passkey-asset-row"][data-asset="BTC"]')
      .getByTestId('passkey-asset-value')
      .filter({ hasText: `${btc(2_100)} BTC` })
      .or(page.getByTestId('passkey-spark-sats').filter({ hasText: '2100 sats' }))
      .first();
    await reloadUntilShown(page, balance, 300_000);
    // This session read every payment as it came and would answer the next page from its memory. A new one read only the
    // first page.
    await reopen();
    await expectDesk(page);
    nextPages = 0;
    const list = page.getByTestId('passkey-spark-history');
    const payments = list.getByTestId('passkey-spark-payment');
    const more = list.getByTestId('passkey-spark-history-more');
    await expect(payments).toHaveCount(20, { timeout: 60_000 });
    await expect(more).toHaveText('Show more');

    // Every wallet reads its payments when it gets an invoice. This one nobody pays; its reads wait for the click.
    const reads = await holdRequests(page, 'GET', PAYMENTS, (query) => !isNextPage(query));
    const pages = await holdRequests(page, 'GET', PAYMENTS, isNextPage);
    await createSparkInvoice(page, '100', 'sats', 'not paid');
    await expect.poll(reads.held, { timeout: 30_000, intervals: [100] }).toBeGreaterThan(0);
    await leaveReceive(page);
    await more.click();
    await expect(more).toHaveText('Loading…');
    await expect(more).toBeDisabled();
    await expect(payments).toHaveCount(20);
    // The click waits for the read: a page asked for now would mean that the list was not being read any more.
    expect(nextPages).toBe(0);
    await reads.release();
    await expect.poll(pages.held, { timeout: 30_000, intervals: [100] }).toBeGreaterThan(0);

    // Before that page answers, another invoice starts a read of the list, which overtakes it: asked for again after it.
    const overtaken = nextPages;
    await createSparkInvoice(page, '100', 'sats', 'not paid either');
    await expect.poll(() => nextPages, { timeout: 30_000, intervals: [100] }).toBeGreaterThan(overtaken);
    await leaveReceive(page);
    await expect(more).toHaveText('Loading…');
    await expect(payments).toHaveCount(20);
    await pages.release();
    await expect(payments).toHaveCount(21, { timeout: 30_000 });
    // A read of exactly these 21 payments offers "Show more" again, so only the loading must have ended.
    await expect(more.filter({ hasText: 'Loading…' })).toHaveCount(0);
  }
});

/**
 * Takes the timed reads of the desk away from `page`: a timer of exactly their pauses (passkey-spark-live.ts,
 * SPARK_FALLBACK_READ_MS; passkey-live.ts, LIVE_FALLBACK_POLL_MS) is never set. Two others that pause 15 s are not set
 * either, and neither can show a payment: the second repeat of a failed load of the app start (RETRY_DELAYS_MS in
 * retried-load.hook.ts: countries, languages, info banner), and the repeat of a Spark read after five failures in a row,
 * which `restore` would name. The timers of 5 s stay: the desk's repeat for an account that still syncs (ACCOUNT_RETRY_MS) reads no
 * Spark wallet and no portfolio, and the read of an open invoice runs only while one is on the screen. Of the timers set
 * before, the reads of the Spark wallet have run out when this returns, and the poll of the other data ends with a
 * short loss of the network, after which the page opens its stream anew. The app sets none of them while the events work;
 * with them broken it would, and could show a payment without one.
 *
 * The repeats of a failed read (after 1, 2, 4 and 8 s) stay as well: `restore` gives the timers back and answers the
 * reads of the Spark wallet that failed. They count from 9 s before this returns, so that the repeat of an earlier one
 * has run by then.
 */
async function dropTimedReads(page: Page): Promise<{ restore: () => Promise<string[]> }> {
  const read = 15_000;
  const counted = 9_000;
  await page.evaluate(
    ({ read, poll }) => {
      type SetTimer = (handler: TimerHandler, delay?: number, ...args: unknown[]) => number;
      const timers = window as unknown as Record<'setTimeout' | 'setInterval', SetTimer> & { e2eTimers?: SetTimer[] };
      const { setTimeout: once, setInterval: repeated } = timers;
      timers.e2eTimers = [once, repeated];
      timers.setTimeout = (handler, delay, ...args) =>
        delay === read ? 0 : once.call(window, handler, delay, ...args);
      timers.setInterval = (handler, delay, ...args) =>
        delay === poll ? 0 : repeated.call(window, handler, delay, ...args);
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
    },
    { read, poll: 60_000 },
  );
  await page.waitForTimeout(read + 1_000 - counted);
  const failed: string[] = [];
  const isRead = (request: Request): boolean =>
    request.method() === 'GET' && /^\/v1\/wallet\/spark\/(state|payments|sends)$/.test(new URL(request.url()).pathname);
  const onResponse = (response: Response): void => {
    if (response.status() >= 400 && isRead(response.request())) failed.push(`${response.status()} ${response.url()}`);
  };
  const onLost = (request: Request): void => {
    if (isRead(request)) failed.push(`${request.failure()?.errorText} ${request.url()}`);
  };
  page.on('response', onResponse);
  page.on('requestfailed', onLost);
  await page.waitForTimeout(counted);
  return {
    restore: async () => {
      page.off('response', onResponse);
      page.off('requestfailed', onLost);
      await page.evaluate(() => {
        type Timers = { setTimeout: unknown; setInterval: unknown; e2eTimers?: unknown[] };
        const timers = window as unknown as Timers;
        if (timers.e2eTimers) [timers.setTimeout, timers.setInterval] = timers.e2eTimers;
      });
      return failed;
    },
  };
}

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
