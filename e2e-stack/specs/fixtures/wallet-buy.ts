import { expect, type Locator, type Page, type Request, type Response, type Route } from '@playwright/test';
import { apiGet, apiPut } from './api-client';
import { loginAs } from './auth';
import { queryRows, waitForRow } from './db';
import { createBankAccount, ensurePersonalDataComplete, syntheticSwissIban, TEST_IBAN, trackRow } from './factories';
import { appSwitch } from './feature-switches';
import { backToDesk, bitcoinReceiveAddress, expectDesk, walletPage } from './passkey-wallet';
import { switchOn } from './password-wallet';

/**
 * The passkey wallet's own bank purchase on /wallet/buy (switch walletBuyFlow) against the real DFX API of the stack,
 * shared by every case that buys through it (passkey-wallet.spec.ts, passkey-password-wallet.spec.ts,
 * passkey-business-history-cases.spec.ts): the amount, the bank transfer of exactly the quote the API answered, and
 * the confirmation of that quote.
 */

/**
 * Whether the harness builds show the wallet's own two steps of the bank purchase. A case that depends on a switch reads
 * it from the switch set of the run (CONTRIBUTING.md; fixtures/feature-switches.ts, followSwitch, through switchOn,
 * which records each on the case): the tile opens /wallet/buy only with walletTradePages on, and /wallet/buy shows the
 * two steps only with walletBuyFlow on. Both are read, so the case records both positions. While it answers false, a
 * case of the two steps proves the off position with expectNoWalletBuyFlow instead of skipping.
 */
export function walletBuyFlowOn(): boolean {
  const pages = switchOn('walletTradePages');
  const flow = switchOn('walletBuyFlow');
  return pages && flow;
}

/**
 * The off position of the wallet's own bank purchase (walletBuyFlowOn false) for a case of its two steps, from the desk
 * of an open wallet: Bank purchase of Receive leads to the app's buy form, in the wallet's page /wallet/buy while
 * walletTradePages is on and as the hand-off to the app's /buy while it is off, and nothing of the two steps or their
 * fitted page shows. PW-TR-022 of passkey-wallet.spec.ts runs the app's form in the wallet's page up to its order.
 */
export async function expectNoWalletBuyFlow(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  const receive = walletPage(page, 'Receive');
  await bitcoinReceiveAddress(receive);
  await receive.getByRole('button', { name: 'Bank purchase' }).click({ timeout: 30_000 });
  // The positions walletBuyFlowOn followed and recorded already.
  if (appSwitch('walletTradePages')) {
    await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 60_000 });
    await expect(walletPage(page, 'Buy').getByRole('heading', { name: 'You spend' })).toBeVisible({ timeout: 60_000 });
  } else {
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 60_000 }).toBe('/buy');
  }
  await expect(page.getByTestId('wallet-buy-form')).toHaveCount(0);
  await expect(page.getByTestId('wallet-buy-primary')).toHaveCount(0);
  await expect(page.locator('main.passkey-fit-main')).toHaveCount(0);
}

// How long the wallet waits for the answer to a confirmation (CONFIRM_TIMEOUT_MS of wallet-buy-quote.hook.ts).
const CONFIRM_TIMEOUT_MS = 20_000;

/** The answer of PUT /v1/buy/paymentInfos as the cases read it. */
export interface BuyOffer {
  id: number;
  routeId: number;
  amount: number;
  currency: { name: string };
  iban: string;
  bic?: string;
  bank?: string;
  name?: string;
  street?: string;
  number?: string;
  zip?: string;
  city?: string;
  country?: string;
  remittanceInfo?: string;
  paymentRequest?: string;
  estimatedAmount: number;
  exchangeRate: number;
  fees: { total: number; dfx: number; network: number };
  exactPrice: boolean;
  isValid: boolean;
  error?: string;
  provisionalApproval?: boolean;
  isPersonalIban?: boolean;
  // The shared collection account the API names next to a personal IBAN held by DFX with a remittance info, and its own
  // payment request (resolveCollectionAlternative of buy.service.ts in DFXswiss/backend).
  collectionAccount?: { iban: string; bic: string; bank?: string; sepaInstant?: boolean };
  collectionPaymentRequest?: string;
  minVolume: number;
  maxVolume: number;
}

/**
 * The exact quote as the wallet asked for it: the API's answer and `requested`, the amount the wallet sent. The page
 * shows, copies and encodes `requested` (the DFX API builds the QR code from it), never the answer's `amount`, which the
 * API rounds down and may lie a cent below (64.07 answers 64.06).
 */
export interface WalletOffer extends BuyOffer {
  requested: number;
}

/** The request of a quote: its amount and currency, and whether it asked for the exact price. */
interface QuoteRequest {
  amount?: number;
  currency?: { name?: string };
  exactPrice?: boolean;
}

/**
 * The exact-price answer of PUT /v1/buy/paymentInfos for `amount` in `currency`, picked by its own request payload
 * (exactPrice, amount and currency, as buy.spec.ts does), never by counting or ordering the answers: an answer of an
 * earlier amount or currency never counts. Start it before the input that asks for the quote.
 */
export function exactBuyQuote(
  page: Page,
  { amount, currency }: { amount: number; currency: string },
  timeout = 60_000,
): Promise<BuyOffer> {
  return page
    .waitForResponse(
      (response: Response) => {
        const request = response.request();
        if (request.method() !== 'PUT' || new URL(response.url()).pathname !== '/v1/buy/paymentInfos') return false;
        const body = (request.postDataJSON() ?? {}) as QuoteRequest;
        return body.exactPrice === true && Number(body.amount) === amount && body.currency?.name === currency;
      },
      { timeout },
    )
    .then(async (response) => {
      expect(response.ok(), `exact quote of ${amount} ${currency}: HTTP ${response.status()}`).toBe(true);
      return (await response.json()) as BuyOffer;
    });
}

/**
 * Opens /wallet/buy from Receive (open already, `receive`) as a visitor does: Receive asks for the network first while
 * more than one family is on (bitcoinReceiveAddress picks Bitcoin), and Bank purchase stays off until then.
 */
export async function bankPurchaseFromReceive(page: Page): Promise<void> {
  const receive = walletPage(page, 'Receive');
  await bitcoinReceiveAddress(receive);
  await receive.getByRole('button', { name: 'Bank purchase' }).click({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 60_000 });
}

/**
 * After the reload of an open wallet and its sign-in: the wallet opens again on the page it stood on (Receive after
 * Back of the buy page, as reloadOpenWallet in passkey-business-history-cases.spec.ts expects it), or on the desk.
 * Waits for either and leads to the desk, where the cases go on.
 */
export async function deskAfterReload(page: Page): Promise<void> {
  const settings = page.getByRole('button', { name: 'Settings' });
  const receive = walletPage(page, 'Receive');
  await expect(settings.or(receive).first()).toBeVisible({ timeout: 30_000 });
  if (await receive.isVisible()) {
    await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
    await expect(receive.getByRole('button', { name: 'Bank purchase' })).toBeVisible({ timeout: 30_000 });
    await backToDesk(page, 'Receive');
  }
  await expectDesk(page);
}

/** A crypto amount as the wallet shows it: the API's number without trailing zeros. */
export function shownCrypto(value: number): string {
  return Number(value)
    .toFixed(8)
    .replace(/\.?0+$/, '');
}

/** An IBAN in groups of four, as the transfer shows it. */
export function shownIban(iban: string): string {
  return iban.replace(/(.{4})/g, '$1 ').trim();
}

/**
 * Step 1 of /wallet/buy: `open` opens the page (the Bank purchase tile; none when it is open already), then the case
 * types `amount`, picks `currency` (CHF and EUR are the segment under the amount), and waits for the exact quote of
 * exactly that amount and currency, watched from before the page opened. Returns it.
 */
export async function quoteInWallet(
  page: Page,
  { amount = 100, currency = 'CHF', open }: { amount?: number; currency?: string; open?: () => Promise<void> } = {},
): Promise<WalletOffer> {
  const exact = exactBuyQuote(page, { amount, currency });
  if (open) await open();
  const buy = walletPage(page, 'Buy');
  await expect(buy.getByRole('heading', { name: 'You spend' })).toBeVisible({ timeout: 60_000 });
  const segment = buy.getByRole('group', { name: 'Pay with' });
  if (await segment.isVisible()) await segment.getByRole('button', { name: currency, exact: true }).click();
  await buy.getByRole('textbox', { name: 'You spend' }).fill(String(amount));
  const offer = await exact;
  expect(offer.id, 'the exact quote has an id').toBeTruthy();
  expect(offer.exactPrice).toBe(true);
  expect(offer.currency.name).toBe(currency);
  // The answer's amount is the requested one rounded down to the cent by the API (floorReadable, a floating-point floor
  // that may lose a cent: 64.07 answers 64.06); the request itself was exactly `amount` (exactBuyQuote).
  expect(amount - Number(offer.amount), `the answer's amount ${offer.amount} for ${amount}`).toBeGreaterThanOrEqual(0);
  expect(amount - Number(offer.amount), `the answer's amount ${offer.amount} for ${amount}`).toBeLessThan(0.0101);
  return { ...offer, requested: amount };
}

/**
 * Step 2 and the confirmation of `offer`: the transfer shows its amount, IBAN and remittance info (each required),
 * "I have transferred" confirms exactly that quote (PUT /v1/buy/paymentInfos/<id>/confirm), and the API keeps it
 * waiting for the payment on the route of the quote itself (its `routeId`), for the wallet's login address on its
 * chain. Ends on the confirmation. With `lateFirstAnswer` the answer to the first confirmation comes after the
 * wallet's deadline: the result is unknown, and "Check again" gets the real 409 of a quote confirmed already.
 */
export async function transferAndConfirm(
  page: Page,
  offer: WalletOffer,
  address: string,
  onTransfer?: () => Promise<void>,
  { lateFirstAnswer = false }: { lateFirstAnswer?: boolean } = {},
): Promise<void> {
  const quoted = walletPage(page, 'Buy');
  await expect(quoted.getByTestId('wallet-buy-received')).toHaveText(shownCrypto(offer.estimatedAmount));
  await expect(quoted.getByTestId('wallet-buy-primary')).toBeEnabled();
  await quoted.getByRole('button', { name: 'Continue to transfer' }).click();

  const transfer = walletPage(page, 'Transfer');
  expect(offer.iban, 'the quote names an IBAN').toBeTruthy();
  expect(offer.remittanceInfo, 'the quote names a remittance info').toBeTruthy();
  // The requested amount, as the page shows it (WalletOffer), not the answer's rounded one.
  await expect(transfer.getByTestId('wallet-buy-amount')).toContainText(offer.requested.toFixed(2));
  await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(offer.iban));
  await expect(transfer.getByTestId('wallet-buy-remittance')).toContainText(offer.remittanceInfo as string);
  if (onTransfer) await onTransfer();

  const confirmPath = `/v1/buy/paymentInfos/${offer.id}/confirm`;
  const isConfirm = (response: Response) =>
    new URL(response.url()).pathname === confirmPath && response.request().method() === 'PUT';
  const done = walletPage(page, 'Buy');
  if (lateFirstAnswer) {
    // The one intervention of the case: the first confirmation goes through to the real API unchanged
    // (route.fetch), only its answer reaches the page after the wallet's deadline (CONFIRM_TIMEOUT_MS of
    // wallet-buy-quote.hook.ts, 20 s). The wallet then says the result is unknown; "Check again" confirms the same quote
    // id once more, and the real API answers that it is confirmed already (409).
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    // Settles once exactly the held answer is handed to the page (after route.fulfill).
    let delivered!: () => void;
    const handedOver = new Promise<void>((resolve) => (delivered = resolve));
    let held = false;
    let heldRequest: Request | undefined;
    const hold = async (route: Route) => {
      if (held || route.request().method() !== 'PUT') return route.fallback();
      held = true;
      heldRequest = route.request();
      const response = await route.fetch();
      await released;
      await route.fulfill({ response });
      delivered();
    };
    const confirmUrl = (url: URL) => url.pathname === confirmPath;
    await page.route(confirmUrl, hold);
    await transfer.getByRole('button', { name: 'I have transferred' }).click();
    await expect(transfer.getByTestId('wallet-buy-unknown')).toBeVisible({ timeout: CONFIRM_TIMEOUT_MS + 20_000 });
    expect(held, 'the first confirmation reached the API').toBe(true);
    const again = page.waitForResponse(isConfirm, { timeout: 30_000 });
    await transfer.getByRole('button', { name: 'Check again' }).click();
    const answer = await again;
    expect(answer.status(), 'the real answer to a quote confirmed already').toBe(409);
    // The wallet reads the code of the 409, never its text (TRANSACTION_REQUEST_ALREADY_CONFIRMED of DFXswiss/backend).
    expect(((await answer.json()) as { code?: string }).code).toBe('TRANSACTION_REQUEST_ALREADY_CONFIRMED');
    await expect(done.getByText('Purchase confirmed before')).toBeVisible({ timeout: 30_000 });
    // The held first answer (the real 200 of the first confirmation) now reaches the page, after the definite result:
    // it changes nothing. The case waits until the browser has the whole answer, then checks the page again.
    const finished = page.waitForEvent('requestfinished', {
      predicate: (request) => request === heldRequest,
      timeout: 30_000,
    });
    release();
    await handedOver;
    await finished;
    await expect(done.getByText('Purchase confirmed before')).toBeVisible();
    await expect(done.getByText('Purchase confirmed', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'I have transferred' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Check again' })).toHaveCount(0);
    await expect(page.getByTestId('wallet-buy-transfer')).toHaveCount(0);
    await page.unroute(confirmUrl, hold);
  } else {
    const confirmed = page.waitForResponse(isConfirm, { timeout: 30_000 });
    await transfer.getByRole('button', { name: 'I have transferred' }).click();
    expect((await confirmed).ok(), 'the confirmation of the quote shown').toBe(true);
    await expect(done.getByText('Purchase confirmed', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(done.getByText('Waiting for the payment')).toBeVisible();
  }

  // The confirmed request is the quote's own, on the quote's own route: no "newest buy" of the user.
  const request = await waitForRow<{ status: string; routeId: number; asset: string; address: string }>(
    `SELECT t.status, t."routeId" AS "routeId", a."uniqueName" AS asset, u.address
       FROM transaction_request t
       JOIN buy b ON b.id = t."routeId"
       JOIN asset a ON a.id = b."assetId"
       JOIN "user" u ON u.id = b."userId"
      WHERE t.id = $1 AND t.status = 'WaitingForPayment'`,
    [offer.id],
    20_000,
  );
  expect(request.routeId).toBe(offer.routeId);
  expect(request.asset).toBe('BitcoinRegtest/BTC');
  expect(request.address).toBe(address);
}

/**
 * Step 2 of `offer` on the details: each copy button of the transfer (amount, remittance info, IBAN, BIC and the five
 * recipient lines, each line the quote names) is pressed as a visitor does, says "Copied", and the browser's clipboard
 * then holds exactly the value of that line of the API's answer; the amount is the requested one (WalletOffer). Needs
 * the clipboard permissions of the page's origin.
 */
export async function expectCopies(page: Page, offer: WalletOffer): Promise<void> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  const transfer = walletPage(page, 'Transfer');
  const value = (text: string | undefined) => (text ?? '').trim();
  const lines: [string, string][] = [
    [`Amount in ${offer.currency.name}`, offer.requested.toFixed(2)],
    ['Remittance info', value(offer.remittanceInfo)],
    ['IBAN', value(offer.iban)],
    ['BIC', value(offer.bic)],
    ['Recipient', value(offer.name)],
    ['Address', `${offer.street ?? ''} ${offer.number ?? ''}`.trim()],
    ['Postal code', value(offer.zip)],
    ['City', value(offer.city)],
    ['Country', value(offer.country)],
  ];
  const copied: string[] = [];
  for (const [label, expected] of lines) {
    if (!expected) continue;
    await transfer.getByRole('button', { name: `${label}: Copy` }).click();
    await expect(transfer.getByRole('button', { name: `${label}: Copied` })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText()), `the clipboard after ${label}`).toBe(expected);
    copied.push(label);
  }
  // At least the four bank details and the recipient: a quote of the API always names them.
  expect(copied).toEqual(expect.arrayContaining(['IBAN', 'BIC', 'Recipient', `Amount in ${offer.currency.name}`]));
}

/**
 * The cases of the wallet's bank purchase that every session kind runs alike (a PRF wallet in passkey-wallet.spec.ts,
 * a password wallet in passkey-password-wallet.spec.ts), on a new account whose wallet is open:
 * - verification first: the new account's quote asks for KYC; the page explains it without a way into the app (no
 *   button in the notice, the main button off, no navigation to /kyc, /profile or /support), owner decision of
 *   2026-12-17;
 * - with the account made ready for a purchase (makeBuyReady, `reopen` per session kind): EUR, its fees in the details,
 *   and its transfer as a GiroCode the app draws; the API's own minimum and the account's limit in CHF (walletAmountLimitCases);
 *   then CHF, its transfer with the Swiss QR bill of the API's answer, every copy button read back from the clipboard
 *   (expectCopies), and the confirmation of exactly that quote with its first answer held past the wallet's deadline:
 *   the result unknown, Check again and the real 409 (transferAndConfirm with `lateFirstAnswer`).
 * `openReceive` opens the Receive page from the desk; `reopen` reloads, signs in and ends on the desk
 * (deskAfterReload).
 */
export async function walletBuyCases(
  page: Page,
  { address, openReceive, reopen }: { address: string; openReceive: () => Promise<void>; reopen: () => Promise<void> },
): Promise<void> {
  const exits: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame() && /\/(kyc|profile|support)(\/|\?|$)/.test(new URL(frame.url()).pathname)) {
      exits.push(frame.url());
    }
  });
  const openTile = async () => {
    await openReceive();
    await bankPurchaseFromReceive(page);
  };
  const buy = walletPage(page, 'Buy');

  // Verification first, explained in the wallet, with the figures the visitor sees (expectVerificationFigures).
  const answers = recordQuoteAnswers(page);
  await openTile();
  const kyc = buy.getByTestId('wallet-buy-kyc');
  await expect(kyc).toBeVisible({ timeout: 60_000 });
  await expect(kyc.getByRole('button')).toHaveCount(0);
  await expect(buy.getByTestId('wallet-buy-primary')).toHaveText('Continue to transfer');
  await expect(buy.getByTestId('wallet-buy-primary')).toBeDisabled();
  await expectVerificationFigures(page, answers.list);
  answers.stop();
  await buy.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
  expect(exits, 'the wallet opens no page of the app').toEqual([]);

  await makeBuyReady(page, address, reopen);

  // EUR: the fees of the exact quote in the details, and the transfer as the GiroCode the app draws. 64.07 is an amount
  // the API's answer rounds down a cent (floorReadable); its GiroCode carries the requested 64.07, and so does the list.
  const eurAmount = 64.07;
  const eur = await quoteInWallet(page, { amount: eurAmount, currency: 'EUR', open: openTile });
  await buy.getByRole('button', { name: /Exchange rate/ }).click();
  await expect(buy.getByTestId('wallet-trade-fees')).toContainText(`${Number(eur.fees.total)} EUR`);
  await expect(buy.getByTestId('wallet-trade-fees')).toContainText(`${Number(eur.fees.dfx)} EUR`);
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  const transfer = walletPage(page, 'Transfer');
  await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(eur.iban));
  await expect(transfer.getByTestId('wallet-buy-amount')).toContainText('64.07');
  expect((eur.paymentRequest ?? '').split(/\r?\n/)[7], "the amount line of the API's payment request").toBe('EUR64.07');
  await transfer.getByRole('button', { name: 'QR Code' }).click();
  await expectGiroCode(transfer.getByTestId('wallet-buy-qr'), eur, eurAmount);
  // Every copy button of the EUR transfer, the amount the requested 64.07 (not the API's rounded answer).
  await transfer.getByRole('button', { name: 'Details' }).click();
  await expectCopies(page, eur);
  await transfer.getByRole('button', { name: 'Back' }).click();

  // The amount limits of the real API in CHF, read from its own answers, never guessed.
  await walletAmountLimitCases(page);

  // CHF: the Swiss QR bill exactly as the API answered it, every copy button against the clipboard, then the
  // confirmation of exactly that quote, whose first answer comes after the wallet's deadline (Check again, the real 409).
  const chf = await quoteInWallet(page, { currency: 'CHF' });
  await transferAndConfirm(
    page,
    chf,
    address,
    async () => {
      const qrTransfer = walletPage(page, 'Transfer');
      await qrTransfer.getByRole('button', { name: 'QR Code' }).click();
      await expectSwissQrBill(qrTransfer.getByTestId('wallet-buy-qr'), chf);
      await qrTransfer.getByRole('button', { name: 'Details' }).click();
      await expectCopies(page, chf);
    },
    { lateFirstAnswer: true },
  );
  expect(exits, 'the wallet opens no page of the app').toEqual([]);
}

/** An answer of PUT /v1/buy/paymentInfos or PUT /v1/buy/quote, with what its request asked for, in arrival order. */
interface QuoteAnswer {
  path: '/v1/buy/paymentInfos' | '/v1/buy/quote';
  amount: number;
  currency?: string;
  status: number;
  body: Promise<Record<string, unknown>>;
}

/** Records every answer of the account's quote and of the public quote (the estimate) until `stop`; none is changed. */
function recordQuoteAnswers(page: Page): { list: QuoteAnswer[]; stop: () => void } {
  const list: QuoteAnswer[] = [];
  const onResponse = (response: Response) => {
    const request = response.request();
    const path = new URL(response.url()).pathname;
    if (request.method() !== 'PUT' || (path !== '/v1/buy/paymentInfos' && path !== '/v1/buy/quote')) return;
    const asked = (request.postDataJSON() ?? {}) as QuoteRequest;
    list.push({
      path,
      amount: Number(asked.amount),
      currency: asked.currency?.name,
      status: response.status(),
      body: response.json().catch(() => ({})) as Promise<Record<string, unknown>>,
    });
  };
  page.on('response', onResponse);
  return { list, stop: () => page.off('response', onResponse) };
}

/**
 * The figures of the verification notice on step 1, against the real answers the page fetched for the amount and the
 * currency it shows (recorded, never intercepted), as the visitor sees them:
 * - with the app switch buyPriceEstimate on (the test switch set, as buy.spec.ts reads it): "You get about", the
 *   exchange rate and the fees of the details are those of the public quote PUT /v1/buy/quote (the estimate);
 * - with it off: "You get about" is the amount the answer of PUT /v1/buy/paymentInfos that decided the page names itself
 *   (its `estimatedAmount`), and stays empty when that answer names none or is a refusal (kycState of
 *   wallet-buy-quote.hook.ts). The page's run ends with the first answer that is no offer, so the first answer of that
 *   amount and currency is the one shown.
 */
async function expectVerificationFigures(page: Page, answers: QuoteAnswer[]): Promise<void> {
  const buy = walletPage(page, 'Buy');
  const amount = Number(await buy.getByRole('textbox', { name: 'You spend' }).inputValue());
  const unit = await buy.getByTestId('wallet-buy-spend').getByTestId('wallet-trade-unit').getAttribute('aria-label');
  const currency = (unit ?? '').replace(/, change$/, '');
  expect(amount, 'the page asks with an amount').toBeGreaterThan(0);
  const of = (path: QuoteAnswer['path']) =>
    answers.filter((answer) => answer.path === path && answer.amount === amount && answer.currency === currency);
  const received = buy.getByTestId('wallet-buy-received');

  if (switchOn('buyPriceEstimate')) {
    await expect
      .poll(() => of('/v1/buy/quote').length, { message: 'the page asks the public quote', timeout: 30_000 })
      .toBeGreaterThan(0);
    const answer = of('/v1/buy/quote')[0];
    expect(answer.status, 'PUT /v1/buy/quote answers with a success').toBeGreaterThanOrEqual(200);
    expect(answer.status, 'PUT /v1/buy/quote answers with a success').toBeLessThan(300);
    const estimate = (await answer.body) as {
      estimatedAmount: number;
      exchangeRate: number;
      fees: { total: number; dfx: number };
    };
    await expect(received).toHaveText(shownCrypto(estimate.estimatedAmount), { timeout: 30_000 });
    await expect(buy.getByTestId('wallet-trade-rate')).toHaveText(
      new RegExp(`^1 \\S+ = ${shownFiatPattern(Number(estimate.exchangeRate))} ${currency}$`),
    );
    await buy.getByRole('button', { name: /Exchange rate/ }).click();
    // Each fee on its own line of the details (its label and its value), never anywhere in the whole panel.
    const feeValue = (label: string) =>
      buy
        .getByTestId('wallet-trade-fees')
        .locator('dl.wtk-fees > div')
        .filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) })
        .locator('dd');
    const escaped = (value: number) => String(Number(value)).replace(/\./g, '\\.');
    await expect(feeValue('DFX fee')).toHaveText(new RegExp(`^${escaped(estimate.fees.dfx)} ${currency} \\(`));
    await expect(feeValue('Total fee')).toHaveText(new RegExp(`^${escaped(estimate.fees.total)} ${currency}$`));
    await buy.getByRole('button', { name: /Exchange rate/ }).click();
    return;
  }

  const deciding = of('/v1/buy/paymentInfos')[0];
  expect(deciding, `an answer of PUT /v1/buy/paymentInfos for ${amount} ${currency}`).toBeTruthy();
  const offer = (await deciding.body) as { estimatedAmount?: unknown };
  const named =
    deciding.status >= 200 && deciding.status < 300 && Number.isFinite(offer.estimatedAmount)
      ? (offer.estimatedAmount as number)
      : undefined;
  await expect(received).toHaveText(named === undefined ? '' : shownCrypto(named), { timeout: 30_000 });
}

/**
 * The amount limits of /wallet/buy against the real API, on step 1 of an account made ready for a purchase: CHF is
 * chosen and its quote of 100 CHF names the API's own minimum and maximum (`minVolume`, `maxVolume`).
 * - An amount the buy does not take (`1,000.50`): the page's hint, "Continue to transfer" off, and no quote request
 *   at all, neither PUT /v1/buy/paymentInfos nor the estimate's PUT /v1/buy/quote (recorded, not intercepted).
 * - Below the minimum: the API's `AmountTooLow` with the minimum in its answer; the page names it ("Minimum amount: …
 *   CHF") and keeps "Continue to transfer" off.
 * - Above the maximum: the API checks a buy quote in this order (DFXswiss/backend, getTxErrors of
 *   src/subdomains/supporting/payment/services/transaction-helper.ts): the account's limit first (:1223, `LimitExceeded`
 *   for an amount above `kycLimit`, the remaining yearly `depositLimit` of a KYC 50 account, getLimits :1123), then the
 *   amount (:1236-1237, `AmountTooHigh` only above `maxAmountChf`, which is `defaultLimit` = `yearlyDefault` of
 *   src/config/config.ts:469, 1 000 000 000 CHF, passed at :345-351). The answer's `maxVolume` is
 *   min(kycLimit, defaultLimit) (:372). `AmountTooHigh` needs more than 1 000 000 000 CHF, which the wallet's amount
 *   field takes (up to 13 digits before the separator, parseBuyAmount) but which lies above the `kycLimit` of the
 *   case's account (its `depositLimit` of 1 000 000, makeBuyReady), so the API answers `LimitExceeded` first; a higher `depositLimit` only moves `maxVolume` up to the same
 *   limit. The case therefore checks what the API answers above
 *   the maximum it names: `LimitExceeded` with that maximum, the page's limit notice without a button, "Continue to
 *   transfer" off. The "Maximum amount" hint of `AmountTooHigh` is checked against the fixtures of
 *   e2e/wallet-buy-flow.spec.ts only.
 * Ends on step 1 in CHF.
 */
export async function walletAmountLimitCases(page: Page): Promise<void> {
  const buy = walletPage(page, 'Buy');
  const field = buy.getByRole('textbox', { name: 'You spend' });
  const reference = exactBuyQuote(page, { amount: 100, currency: 'CHF' });
  await field.fill('100');
  const segment = buy.getByRole('group', { name: 'Pay with' });
  if (await segment.isVisible()) await segment.getByRole('button', { name: 'CHF', exact: true }).click();
  const { minVolume, maxVolume } = await reference;
  expect(Number(minVolume), 'the API names a minimum').toBeGreaterThan(0.01);
  expect(Number(maxVolume), 'the API names a maximum').toBeGreaterThan(Number(minVolume));

  // An amount the buy does not take (a thousands separator): the page says how to type it, keeps "Continue to
  // transfer" off and asks the API for no quote. Every quote request is recorded, none is intercepted; the wait covers
  // the typing pause before a request (QUOTE_DEBOUNCE_MS of wallet-buy-quote.hook.ts, 500 ms) several times over.
  // The account's quote and the public quote of the estimate (buyPriceEstimate) alike.
  const invalidQuotes: string[] = [];
  const recordQuote = (request: Request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'PUT' && (path === '/v1/buy/paymentInfos' || path === '/v1/buy/quote'))
      invalidQuotes.push(`${path} ${request.postData() ?? ''}`);
  };
  page.on('request', recordQuote);
  await field.fill('1,000.50');
  await expect(buy.getByTestId('wallet-buy-limit')).toHaveText(
    'Enter the amount without sign and thousands separator, with at most two decimals.',
  );
  await expect(buy.getByTestId('wallet-buy-primary')).toHaveText('Continue to transfer');
  await expect(buy.getByTestId('wallet-buy-primary')).toBeDisabled();
  await page.waitForTimeout(3_000);
  await expect(buy.getByTestId('wallet-buy-primary')).toBeDisabled();
  page.off('request', recordQuote);
  expect(invalidQuotes, 'no quote request for an amount the buy does not take').toEqual([]);

  const answerFor = (amount: number) =>
    page
      .waitForResponse(
        (response) => {
          const request = response.request();
          if (request.method() !== 'PUT' || new URL(response.url()).pathname !== '/v1/buy/paymentInfos') return false;
          const body = (request.postDataJSON() ?? {}) as QuoteRequest;
          return Number(body.amount) === amount && body.currency?.name === 'CHF';
        },
        { timeout: 60_000 },
      )
      .then(async (response) => (await response.json()) as BuyOffer);

  // Below the minimum.
  const low = Math.floor((Number(minVolume) / 2) * 100) / 100;
  expect(low, 'an amount below the minimum that the field takes').toBeGreaterThan(0);
  const lowAnswer = answerFor(low);
  await field.fill(String(low));
  const tooLow = await lowAnswer;
  expect(tooLow.error, `the API's answer to ${low} CHF`).toBe('AmountTooLow');
  await expect(buy.getByTestId('wallet-buy-limit')).toHaveText(
    new RegExp(`^Minimum amount: ${shownFiatPattern(Number(tooLow.minVolume))} CHF$`),
    { timeout: 30_000 },
  );
  await expect(buy.getByTestId('wallet-buy-primary')).toHaveText('Continue to transfer');
  await expect(buy.getByTestId('wallet-buy-primary')).toBeDisabled();

  // Above the maximum the API names: its account limit, which it checks before the amount (see above).
  const high = Math.floor(Number(maxVolume)) + 1;
  expect(high, 'an amount above the maximum that the field takes').toBeLessThan(1_000_000_000);
  const highAnswer = answerFor(high);
  await field.fill(String(high));
  const tooHigh = await highAnswer;
  expect(tooHigh.error, `the API's answer to ${high} CHF`).toBe('LimitExceeded');
  expect(Number(tooHigh.maxVolume), 'the answer names the same maximum').toBe(Number(maxVolume));
  const notice = buy.getByTestId('wallet-buy-kyc');
  await expect(notice).toContainText('This purchase is above your trading limit.', { timeout: 30_000 });
  await expect(notice.getByRole('button')).toHaveCount(0);
  await expect(buy.getByTestId('wallet-buy-primary')).toHaveText('Continue to transfer');
  await expect(buy.getByTestId('wallet-buy-primary')).toBeDisabled();
}

/** A fiat amount with two decimals as the wallet shows it, any thousands separator between groups of three. */
function shownFiatPattern(value: number): string {
  const [whole, decimals] = value.toFixed(2).split('.');
  return `${whole.replace(/\B(?=(\d{3})+$)/g, "[\\s\\u2009\\u202f',]?")}\\.${decimals}`;
}

/**
 * The QR code of a EUR quote: the GiroCode (EPC069-12) the app draws from the quote's payment text, which it carries
 * in `data-qr-value`. Its lines name the quote's BIC, IBAN, amount in EUR and remittance info, and the drawn code is
 * the app's own (no image of the API).
 */
export async function expectGiroCode(qr: Locator, offer: BuyOffer, requested: number): Promise<void> {
  await expect(qr.locator('svg')).toBeVisible();
  await expect(qr.getByRole('img', { name: 'Swiss QR Bill' })).toHaveCount(0);
  const value = (await qr.getAttribute('data-qr-value')) ?? '';
  expect(value, 'the drawn code is the quote payment text').toBe(offer.paymentRequest);
  const lines = value.split(/\r?\n/);
  expect(lines[0]).toBe('BCD');
  expect(lines[3]).toBe('SCT');
  expect(lines[4], 'BIC').toBe(offer.bic);
  expect(lines[6].replace(/\s+/g, ''), 'IBAN').toBe(offer.iban.replace(/\s+/g, ''));
  // The API builds the payment text from the requested amount (generateQRCode, dto.amount), not from the answer's
  // rounded `amount`: its amount line is exactly the requested amount.
  expect(lines[7], 'currency and the requested amount').toBe(`EUR${requested}`);
  expect(offer.remittanceInfo, 'the quote names a remittance info').toBeTruthy();
  expect(lines.slice(8), 'remittance info').toContain(offer.remittanceInfo);
}

/**
 * The QR code of a CHF quote: the Swiss QR bill the API answers as an SVG, shown as that image. Any other answer (a
 * payment text, nothing) fails: the wallet draws no stand-in.
 */
export async function expectSwissQrBill(qr: Locator, offer: BuyOffer): Promise<void> {
  const bill = offer.paymentRequest ?? '';
  expect(bill.trimStart().startsWith('<svg'), 'the CHF quote carries the Swiss QR bill as an SVG').toBe(true);
  await expect(qr.getByRole('img', { name: 'Swiss QR Bill' })).toHaveAttribute(
    'src',
    `data:image/svg+xml;utf8,${encodeURIComponent(bill)}`,
  );
  await expect(qr).toHaveAttribute('data-qr-value', bill);
}

/**
 * PW-TR-014: a provisionally approved account (KYC level 30, complete data, no trade approval, the approval set
 * through the API's own support endpoint as `e2e-stack/specs/buy.spec.ts` does). Its quote is marked provisional: the
 * transfer shows the deposit details of exactly that quote with the provisional note and offers no "I have
 * transferred".
 */
export async function walletProvisionalCase(
  page: Page,
  { address, openTile, reopen }: { address: string; openTile: () => Promise<void>; reopen: () => Promise<void> },
): Promise<void> {
  const user = await waitForRow<{ userDataId: number }>(
    `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
    [address],
    30_000,
  );
  trackRow('user_data', user.userDataId);
  await queryRows(`UPDATE user_data SET "kycLevel" = 30, "tradeApprovalDate" = NULL WHERE id = $1`, [user.userDataId]);
  await ensurePersonalDataComplete(user.userDataId, {});
  const { jwt: supportJwt } = await loginAs('Support');
  const approval = await apiPut<{ id: number; provisionalApprovalDate?: string }>(
    `support/${user.userDataId}/provisionalApproval`,
    { enabled: true },
    { jwt: supportJwt },
  );
  expect(approval.provisionalApprovalDate).toBeTruthy();
  await reopen();

  const exact = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === '/v1/buy/paymentInfos' &&
      (response.request().postDataJSON() as QuoteRequest | null)?.exactPrice === true,
    { timeout: 60_000 },
  );
  await openTile();
  const offer = (await (await exact).json()) as BuyOffer;
  expect(offer.provisionalApproval, 'the quote is marked provisionally approved').toBe(true);
  const buy = walletPage(page, 'Buy');
  await expect(buy.getByTestId('wallet-buy-primary')).toBeEnabled({ timeout: 60_000 });
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  const transfer = walletPage(page, 'Transfer');
  await expect(transfer.getByTestId('wallet-buy-provisional')).toBeVisible();
  await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(offer.iban));
  if (offer.remittanceInfo) {
    await expect(transfer.getByTestId('wallet-buy-remittance')).toContainText(offer.remittanceInfo);
  }
  await expect(transfer.getByTestId('wallet-buy-transferred')).toHaveCount(0);
}

/**
 * PW-TR-020: the real API refuses a quote with a personal IBAN, and the wallet asks once again without one (owner
 * decision of 2026-12-23). The account is made ready (KYC 50), so the session's user carries the API's capability
 * canRequestPersonalIban; then its KYC is lowered to 30 by SQL, with a provisional approval through the API's support
 * endpoint (as PW-TR-014), without a new sign-in, so the wallet still holds the capability of that session. The link's
 * selector `?personal-iban=Frick`, reached inside the app, asks for Bank Frick: the stack issues no Frick vIBAN (API
 * role) and its fallback refuses an account below KYC 50 with 400 and the code KycRequired (collectionAccountOrThrow of
 * src/subdomains/core/buy-crypto/routes/buy/buy.service.ts in DFXswiss/backend, reached from resolveBankInfo for the
 * explicit Frick selector). The wallet then asks without a personal IBAN; that quote is the provisional one, and step
 * 2 shows its deposit details with the hint of the fallback. No answer is intercepted.
 */
export async function walletRefusedPersonalIbanCase(
  page: Page,
  { address, openTile, reopen }: { address: string; openTile: () => Promise<void>; reopen: () => Promise<void> },
): Promise<void> {
  // The account made ready, and the user of the new session loaded with the capability.
  const userDataId = await makeBuyReady(page, address, async () => {
    const loaded = page.waitForResponse(
      async (response) => {
        if (response.request().method() !== 'GET' || new URL(response.url()).pathname !== '/v2/user') return false;
        if (!response.ok()) return false;
        const body = (await response.json().catch(() => ({}))) as {
          capabilities?: { canRequestPersonalIban?: unknown };
        };
        return body.capabilities?.canRequestPersonalIban === true;
      },
      { timeout: 60_000 },
    );
    await reopen();
    await loaded;
  });
  await queryRows(`UPDATE user_data SET "kycLevel" = 30, "tradeApprovalDate" = NULL WHERE id = $1`, [userDataId]);
  const { jwt: supportJwt } = await loginAs('Support');
  const approval = await apiPut<{ provisionalApprovalDate?: string }>(
    `support/${userDataId}/provisionalApproval`,
    { enabled: true },
    { jwt: supportJwt },
  );
  expect(approval.provisionalApprovalDate).toBeTruthy();

  // The page of the tile first, its own quote (without a selector) answered and settled, so no request of it is counted
  // below.
  await openTile();
  const buy = walletPage(page, 'Buy');
  await expect(buy.getByTestId('wallet-buy-primary')).toBeEnabled({ timeout: 60_000 });

  // From here on every quote request in the order the page sends it, with what it asked for and its answer.
  type Answer = { status: number; code?: unknown; offer?: BuyOffer };
  const sequence: { provider?: string; exactPrice: boolean; answer: Promise<Answer> }[] = [];
  const record = (request: Request) => {
    if (request.method() !== 'PUT' || new URL(request.url()).pathname !== '/v1/buy/paymentInfos') return;
    const body = (request.postDataJSON() ?? {}) as { personalIbanProvider?: string; exactPrice?: boolean };
    const answer = request.response().then(async (response): Promise<Answer> => {
      if (!response) return { status: 0 };
      const json = (await response.json().catch(() => ({}))) as BuyOffer & { code?: unknown };
      return response.ok()
        ? { status: response.status(), offer: json }
        : { status: response.status(), code: json.code };
    });
    sequence.push({ provider: body.personalIbanProvider, exactPrice: body.exactPrice === true, answer });
  };
  page.on('request', record);
  // The link's selector, reached inside the app (the session and its loaded user stay).
  await page.evaluate(() => {
    window.history.pushState({}, '', '/wallet/buy?personal-iban=Frick');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(buy.getByTestId('wallet-buy-primary')).toBeEnabled({ timeout: 60_000 });
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  const transfer = walletPage(page, 'Transfer');
  await expect(transfer.getByTestId('wallet-buy-personal-iban-fallback')).toHaveText(
    'Your personal IBAN cannot be used for this purchase right now - the payment details show the IBAN DFX offers instead.',
  );
  await expect(transfer.getByTestId('wallet-buy-provisional')).toBeVisible();
  // Room for any further request the page might still send; none may come.
  await page.waitForTimeout(3_000);
  page.off('request', record);
  const answers = await Promise.all(sequence.map((entry) => entry.answer));
  const steps = sequence.map((entry, index) => ({ ...entry, ...answers[index] }));

  // First the Bank Frick request(s), each refused with 400 KycRequired (collectionAccountOrThrow of buy.service.ts).
  const firstWithout = steps.findIndex((step) => step.provider === undefined);
  expect(firstWithout, 'the wallet asked for Bank Frick first').toBeGreaterThan(0);
  for (const step of steps.slice(0, firstWithout)) {
    expect(step.provider, 'before the fallback only Bank Frick requests').toBe('Frick');
    expect(step.status, 'the real refusal of the Bank Frick quote').toBe(400);
    expect(step.code, 'its code').toBe('KycRequired');
  }
  // Then exactly one pair without a provider, the first request and its exact price, both answered; nothing after it.
  const pair = steps.slice(firstWithout);
  expect(pair.map((step) => [step.provider ?? null, step.exactPrice]).sort(), 'one pair without a provider').toEqual([
    [null, false],
    [null, true],
  ]);
  // Both answered by the API with a success (2xx); a request without an answer (status 0) is no answer.
  for (const step of pair) {
    expect(step.status, 'the quote without a personal IBAN answered with a success').toBeGreaterThanOrEqual(200);
    expect(step.status, 'the quote without a personal IBAN answered with a success').toBeLessThan(300);
  }
  // The held transfer is the exact answer of that pair (the provisional quote): its quote id, IBAN and remittance info.
  const offer = pair.find((step) => step.exactPrice)?.offer as BuyOffer;
  expect(offer.provisionalApproval, 'the quote without a personal IBAN is the provisional one').toBe(true);
  await expect(transfer.getByTestId('wallet-buy-details'), 'the held quote is the exact answer').toHaveAttribute(
    'data-quote-id',
    String(offer.id),
  );
  await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(offer.iban));
  if (offer.remittanceInfo) {
    await expect(transfer.getByTestId('wallet-buy-remittance')).toContainText(offer.remittanceInfo);
  } else {
    await expect(transfer.getByTestId('wallet-buy-remittance'), 'no remittance row without one').toHaveCount(0);
  }
}

/**
 * PW-TR-021: the link's personal IBAN selector `?personal-iban=frick` follows the currencies GET /v1/fiat flags with
 * personalIbanAvailable (personalIbanCurrencies of src/util/personal-iban.ts). The account is made ready (KYC 50) and the
 * session's user carries canRequestPersonalIban, as in PW-TR-020. In the stack CHF carries the flag and AED does not
 * (e2e-stack/scripts/up.sh offers AED on the buy screen without a personal IBAN, as buy.spec.ts reads it):
 * - CHF: every quote request asks for Bank Frick (`personalIbanProvider` Frick); for a new amount of 120 the case waits
 *   for both requests (the quote and its exact price, recorded by amount and `exactPrice`) before it changes the
 *   currency;
 * - AED: no quote request names a provider, and step 1 says before the offer that the personal IBAN is only available
 *   for the flagged currencies, with the main button locked until "Continue without personal IBAN";
 * - after that click the page shows the API's own answer to the quote without a provider: the stack refuses a bank
 *   transfer in AED with 400 PersonalIbanCurrencyNotSupported (as buy.spec.ts reads it), and the wallet shows its
 *   message. No answer is intercepted.
 */
export async function walletPersonalIbanCurrenciesCase(
  page: Page,
  { address, openTile, reopen }: { address: string; openTile: () => Promise<void>; reopen: () => Promise<void> },
): Promise<void> {
  // The currencies as the API flags them; the case depends on CHF with and AED without a personal IBAN.
  const fiats = await apiGet<{ name: string; sellable?: unknown; personalIbanAvailable?: unknown }[]>('fiat');
  const chf = fiats.find((fiat) => fiat.name === 'CHF');
  const aed = fiats.find((fiat) => fiat.name === 'AED');
  expect(chf?.personalIbanAvailable, 'GET /v1/fiat offers a personal IBAN for CHF').toBe(true);
  expect(aed?.sellable, 'GET /v1/fiat offers AED on the buy screen').toBe(true);
  expect(aed?.personalIbanAvailable, 'GET /v1/fiat offers no personal IBAN for AED').toBe(false);

  // The account made ready, and the user of the new session loaded with the capability.
  await makeBuyReady(page, address, async () => {
    const loaded = page.waitForResponse(
      async (response) => {
        if (response.request().method() !== 'GET' || new URL(response.url()).pathname !== '/v2/user') return false;
        if (!response.ok()) return false;
        const body = (await response.json().catch(() => ({}))) as {
          capabilities?: { canRequestPersonalIban?: unknown };
        };
        return body.capabilities?.canRequestPersonalIban === true;
      },
      { timeout: 60_000 },
    );
    await reopen();
    await loaded;
  });

  // The page of the tile first, its own quote (without a selector) answered and settled, so no request of it is counted
  // below.
  await openTile();
  const buy = walletPage(page, 'Buy');
  await expect(buy.getByTestId('wallet-buy-primary')).toBeEnabled({ timeout: 60_000 });

  // From here on every quote request, with its amount, currency, provider and whether it asked for the exact price.
  const quotes: { amount: number; currency?: string; provider?: string; exactPrice: boolean }[] = [];
  const record = (request: Request) => {
    if (request.method() !== 'PUT' || new URL(request.url()).pathname !== '/v1/buy/paymentInfos') return;
    const body = (request.postDataJSON() ?? {}) as QuoteRequest & { personalIbanProvider?: string };
    quotes.push({
      amount: Number(body.amount),
      currency: body.currency?.name,
      provider: body.personalIbanProvider,
      exactPrice: body.exactPrice === true,
    });
  };
  page.on('request', record);
  // CHF: the quote asks for Bank Frick. Watched from before the link's selector: when CHF is chosen already, the page
  // asks right after the selector, and choosing CHF again sends nothing new.
  const chfAnswer = page.waitForResponse(
    (response) => {
      const request = response.request();
      if (request.method() !== 'PUT' || new URL(response.url()).pathname !== '/v1/buy/paymentInfos') return false;
      const body = (request.postDataJSON() ?? {}) as QuoteRequest & { personalIbanProvider?: string };
      return body.currency?.name === 'CHF' && body.personalIbanProvider === 'Frick';
    },
    { timeout: 60_000 },
  );
  // The link's selector, reached inside the app (the session and its loaded user stay).
  await page.evaluate(() => {
    window.history.pushState({}, '', '/wallet/buy?personal-iban=frick');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page).toHaveURL(/\/wallet\/buy\?personal-iban=frick(&|$)/, { timeout: 30_000 });
  await chooseWalletCurrency(page, 'CHF');
  await chfAnswer;
  // A new amount: before the currency changes, both CHF requests of 120 are sent (the quote and its exact price), both
  // asking for Bank Frick, so the switch to AED cannot drop the debounced request of the new amount unseen.
  await buy.getByRole('textbox', { name: 'You spend' }).fill('120');
  await expect
    .poll(
      () =>
        quotes
          .filter((quote) => quote.currency === 'CHF' && quote.amount === 120 && quote.provider === 'Frick')
          .map((quote) => quote.exactPrice)
          .sort(),
      { message: 'the quote and the exact price of 120 CHF, both asking for Bank Frick', timeout: 60_000 },
    )
    .toEqual(expect.arrayContaining([false, true]));

  // AED: no provider, and the notice before the offer.
  const aedAnswer = page.waitForResponse(
    (response) => {
      const request = response.request();
      if (request.method() !== 'PUT' || new URL(response.url()).pathname !== '/v1/buy/paymentInfos') return false;
      return ((request.postDataJSON() ?? {}) as QuoteRequest).currency?.name === 'AED';
    },
    { timeout: 60_000 },
  );
  await chooseWalletCurrency(page, 'AED');
  const notice = buy.getByTestId('wallet-buy-personal-iban');
  await expect(notice).toContainText('Your requested personal IBAN is only available for', { timeout: 60_000 });
  await expect(notice).toContainText('CHF');
  await expect(notice).toContainText('so it was not used for this offer.');
  await expect(buy.getByTestId('wallet-buy-primary')).toBeDisabled();
  const refused = await aedAnswer;
  expect(refused.status(), "the API's answer to a bank transfer in AED").toBe(400);
  const body = (await refused.json()) as { message?: unknown };
  expect(JSON.stringify(body)).toContain('PersonalIbanCurrencyNotSupported');
  // The answer came; the notice still holds the page until it is acknowledged.
  await expect(notice).toBeVisible();
  await expect(buy.getByTestId('wallet-buy-error')).toHaveCount(0);
  await expect(buy.getByTestId('wallet-buy-primary')).toBeDisabled();

  // "Continue without personal IBAN": the page shows the API's answer, its message as it came.
  await notice.getByRole('button', { name: 'Continue without personal IBAN' }).click();
  await expect(notice).toHaveCount(0);
  const error = buy.getByTestId('wallet-buy-error');
  await expect(error).toBeVisible({ timeout: 60_000 });
  if (typeof body.message === 'string') await expect(error).toContainText(body.message);
  page.off('request', record);

  const chfQuotes = quotes.filter((quote) => quote.currency === 'CHF');
  const aedQuotes = quotes.filter((quote) => quote.currency === 'AED');
  expect(chfQuotes.length, 'CHF quotes after the link').toBeGreaterThan(0);
  expect(
    chfQuotes.filter((quote) => quote.provider !== 'Frick'),
    'every CHF quote asks for Bank Frick',
  ).toEqual([]);
  expect(aedQuotes.length, 'AED quotes after the link').toBeGreaterThan(0);
  expect(
    aedQuotes.filter((quote) => quote.provider !== undefined),
    'no AED quote names a provider',
  ).toEqual([]);
}

/**
 * Chooses `currency` on step 1 of /wallet/buy as a visitor does: the segment "Pay with" while the page offers at most
 * three currencies, else the currency menu of the amount ("<name>, change", the list "Choose a currency").
 */
async function chooseWalletCurrency(page: Page, currency: string): Promise<void> {
  const buy = walletPage(page, 'Buy');
  const segment = buy.getByRole('group', { name: 'Pay with' });
  if (await segment.isVisible()) {
    await segment.getByRole('button', { name: currency, exact: true }).click();
    await expect(segment.getByRole('button', { name: currency, exact: true })).toHaveAttribute('aria-pressed', 'true');
    return;
  }
  const unit = buy.getByTestId('wallet-buy-spend').getByTestId('wallet-trade-unit');
  if ((await unit.getAttribute('aria-label')) === `${currency}, change`) return;
  await unit.click();
  await buy.getByRole('listbox', { name: 'Choose a currency' }).getByRole('option', { name: currency }).click();
  await expect(unit).toHaveAttribute('aria-label', `${currency}, change`);
}

/**
 * PW-TR-015 on an account made ready for a purchase:
 * - confirmed before: the quote is confirmed through the API directly (as `buy.spec.ts` does), then "I have
 *   transferred" gets the API's 409 and the wallet says the purchase was confirmed before, without claiming it waits
 *   for the payment;
 * - no longer valid: a new quote A whose request is made older than the API's waiting days (`txRequestWaitingExpiryDays`
 *   of DFXswiss/backend, 7) by SQL; the API answers 400 "Transaction request is expired" and the wallet asks for no
 *   second transfer. "New offer" on step 2 asks the API again: a fresh quote B (another id) opens its transfer. B is
 *   made older too and gets the same 400; Back to step 1 offers no transfer for B again, only "New offer", which brings
 *   a fresh quote C (another id) whose transfer opens. The answers are recorded, never intercepted.
 */
export async function walletConfirmedBeforeAndDeadCase(
  page: Page,
  { openTile }: { openTile: () => Promise<void> },
): Promise<void> {
  const jwt = (await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))) as string;
  expect(jwt).toBeTruthy();

  const first = await quoteInWallet(page, { amount: 110, open: openTile });
  await apiPut(`buy/paymentInfos/${first.id}/confirm`, undefined, { jwt });
  const buy = walletPage(page, 'Buy');
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  const earlier = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/v1/buy/paymentInfos/${first.id}/confirm` &&
      response.request().method() === 'PUT',
    { timeout: 30_000 },
  );
  await walletPage(page, 'Transfer').getByRole('button', { name: 'I have transferred' }).click();
  expect((await earlier).status(), 'the real 409 of a quote confirmed before').toBe(409);
  await expect(buy.getByText('Purchase confirmed before')).toBeVisible({ timeout: 30_000 });
  await expect(buy.getByText('Waiting for the payment')).toHaveCount(0);
  await buy.getByRole('button', { name: 'To the wallet' }).click();

  // A: made older than the waiting days, "I have transferred" gets the real 400; on step 2 "New offer" asks again.
  const transfer = walletPage(page, 'Transfer');
  const a = await quoteInWallet(page, { amount: 120, open: openTile });
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  await expireAndTransfer(page, a.id);
  const b = await newOfferOpensTransfer(page, a.id, 120, () =>
    transfer.getByRole('button', { name: 'New offer' }).click(),
  );

  // B: made older too, the real 400 again; Back to step 1, where the same quote id opens no transfer again and the main
  // button "New offer" asks again.
  await expireAndTransfer(page, b.id);
  await transfer.getByRole('button', { name: 'Back' }).click();
  await expect(buy.getByTestId('wallet-buy-dead')).toBeVisible();
  await expect(buy.getByTestId('wallet-buy-primary')).toHaveText('New offer');
  await newOfferOpensTransfer(page, b.id, 120, () => buy.getByTestId('wallet-buy-primary').click());
}

/**
 * On the open transfer of the quote `id` (step 2): makes it older than the API's waiting days by SQL and presses "I have
 * transferred": the real 400 "Transaction request is expired", the dead notice and no second transfer. Ends on step 2.
 */
async function expireAndTransfer(page: Page, id: number): Promise<void> {
  await queryRows(`UPDATE transaction_request SET created = NOW() - INTERVAL '8 days' WHERE id = $1`, [id]);
  const transfer = walletPage(page, 'Transfer');
  await expect(transfer.getByTestId('wallet-buy-details')).toHaveAttribute('data-quote-id', String(id));
  const expired = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/v1/buy/paymentInfos/${id}/confirm` &&
      response.request().method() === 'PUT',
    { timeout: 30_000 },
  );
  await transfer.getByRole('button', { name: 'I have transferred' }).click();
  const answer = await expired;
  expect(answer.status()).toBe(400);
  expect(((await answer.json()) as { message?: string }).message).toBe('Transaction request is expired');
  await expect(transfer.getByTestId('wallet-buy-dead')).toContainText('do not transfer it again');
  await expect(transfer.getByTestId('wallet-buy-transferred')).toHaveCount(0);
}

/**
 * "New offer" (`press`, on step 2 or step 1) asks the real API again: the new exact quote of the same amount in CHF, a
 * quote of its own (another id than the dead one, recorded from before the press, never intercepted), is payable, and
 * "Continue to transfer" opens exactly its transfer. Returns it, on step 2.
 */
async function newOfferOpensTransfer(
  page: Page,
  deadId: number,
  amount: number,
  press: () => Promise<void>,
): Promise<BuyOffer> {
  const fresh = waitForExactQuote(page, (body) => Number(body.amount) === amount && body.currency?.name === 'CHF');
  await press();
  const offer = await fresh;
  expect(offer.id, 'New offer brings a quote of its own').not.toBe(deadId);
  const buy = walletPage(page, 'Buy');
  await expect(buy.getByTestId('wallet-buy-primary')).toHaveText('Continue to transfer', { timeout: 60_000 });
  await expect(buy.getByTestId('wallet-buy-primary')).toBeEnabled({ timeout: 60_000 });
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  const transfer = walletPage(page, 'Transfer');
  await expect(transfer.getByTestId('wallet-buy-details')).toHaveAttribute('data-quote-id', String(offer.id));
  await expect(transfer.getByTestId('wallet-buy-dead')).toHaveCount(0);
  await expect(transfer.getByTestId('wallet-buy-transferred')).toHaveText('I have transferred');
  return offer;
}

/**
 * PW-TR-016: the Bank Frick default against the real API, on an account made ready for a purchase. The account's
 * personal IBANs are planted (an active Bank Frick row and a legacy Yapeal row for CHF, each with an IBAN invented per
 * run, clearing 00000): with KYC 50 and the Yapeal row, the wallet asks for Bank Frick by default
 * (planPersonalIbanRequest of src/util/personal-iban-choice.ts). The planted rows feed this choice of the wallet
 * (GET /v1/buy/personalIban) and the quote without a selector: without `personalIbanProvider`, resolveBankInfo first
 * reads the account's active receiving personal IBAN of the currency (getActiveReceivingForUserAndCurrency,
 * buy.service.ts:823-826) and answers with it (:850-856), the planted Bank Frick row. Only the Frick request does not
 * read them, because it fails before on the missing Frick service: the stack answers the Frick request with the
 * collection account (DFXswiss/backend 724c2d2f): the API runs with CRON_ROLE=all (e2e-stack/env/api.env:20), so issuesWorkerBankIbans
 * holds (buy.service.ts:880-882); resolveBankInfo then calls getOrCreateFrickForUser (buy.service.ts:727-735), which
 * first checks frickVibanProvider.isAvailable() (virtual-iban.service.ts:524-527); the stack has no Frick service, the
 * issuance fails, and the API answers the collection account with a remittance info (collectionAccountOrThrow,
 * buy.service.ts:755, isPersonalIban false at :982).
 * The wallet does not take that answer as Bank Frick: readPersonalIbanAnswer (personal-iban-choice.ts:177-191) needs
 * isPersonalIban, the Bank Frick name and holder (isVerifiedFrickPersonalIbanResponse, src/util/personal-iban.ts:176)
 * and calls the answer not verified, so step 1 asks to acknowledge it (wallet-buy-flow.tsx: payable needs no
 * acknowledgement, the notice wallet-buy-personal-iban) and offers no switch to the legacy Yapeal IBAN (switchTarget
 * needs a verified Bank Frick answer, personal-iban-choice.ts:192-200). The step-2 switch to Yapeal therefore cannot
 * run in the stack. Going on without the personal IBAN asks again without a selector; the API answers with the planted
 * Bank Frick IBAN as a personal IBAN (Bank Frick, DFX AG, with a remittance info) and names next to it the shared
 * collection account with its own payment request (resolveCollectionAlternative of buy.service.ts). The transfer shows
 * exactly that quote and offers exactly that collection account (its IBAN, BIC and bank, the same remittance info, its
 * QR code), never one of the wallet's own; the choice stays over Back by the arrow of the title bar and Continue to
 * transfer (the same quote id, again on the collection account), and a second click leads back. "I have transferred"
 * then confirms exactly that quote id on its own route.
 */
export async function walletProviderSwitchCase(
  page: Page,
  { address, openTile, reopen }: { address: string; openTile: () => Promise<void>; reopen: () => Promise<void> },
): Promise<void> {
  const user = await waitForRow<{ userDataId: number }>(
    `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
    [address],
    30_000,
  );
  const bankOf = async (name: string) => {
    const [bank] = await queryRows<{ id: number }>(
      `SELECT id FROM bank WHERE name = $1 AND currency = 'CHF' ORDER BY receive DESC, id LIMIT 1`,
      [name],
    );
    if (!bank) throw new Error(`The stack seeds no ${name} bank for CHF: PW-TR-016 cannot plant its personal IBAN`);
    return bank.id;
  };
  const [chf] = await queryRows<{ id: number }>(`SELECT id FROM fiat WHERE name = 'CHF'`);
  const frickIban = syntheticSwissIban();
  const yapealIban = syntheticSwissIban();
  for (const [iban, bankId] of [
    [frickIban, await bankOf('Bank Frick')],
    [yapealIban, await bankOf('Yapeal')],
  ] as [string, number][]) {
    const [row] = await queryRows<{ id: number }>(
      `INSERT INTO virtual_iban (iban, "currencyId", active, status, "userDataId", "bankId", "activatedAt", created, updated)
       VALUES ($1, $2, true, 'Active', $3, $4, NOW(), NOW(), NOW()) RETURNING id`,
      [iban, chf.id, user.userDataId, bankId],
    );
    trackRow('virtual_iban', row.id);
  }
  await reopen();

  // Bank Frick by default: the wallet asks for it in CHF. The planted rows are CHF, and the Frick default follows the
  // Yapeal row of the chosen currency (getYapealAlternative in src/util/personal-iban-choice.ts): the case chooses CHF
  // itself (the page may open in EUR) and counts CHF quotes only. The stack's answer is the collection account, not a
  // personal IBAN (see the comment of this function).
  const chfOnly = (body: QuoteRequest & { personalIbanProvider?: string }) => body.currency?.name === 'CHF';
  const frickQuote = waitForExactQuote(page, (body) => chfOnly(body) && body.personalIbanProvider === 'Frick');
  await openTile();
  const buy = walletPage(page, 'Buy');
  await expect(buy.getByRole('heading', { name: 'You spend' })).toBeVisible({ timeout: 60_000 });
  const segment = buy.getByRole('group', { name: 'Pay with' });
  await expect(segment.getByRole('button', { name: 'CHF', exact: true })).toBeVisible({ timeout: 30_000 });
  await segment.getByRole('button', { name: 'CHF', exact: true }).click();
  await expect(segment.getByRole('button', { name: 'CHF', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const frick = await frickQuote;
  const planted = [frickIban, yapealIban];
  expect(frick.currency.name).toBe('CHF');
  expect(frick.iban, 'the Frick request is answered with an IBAN').toBeTruthy();
  expect(planted, 'the answer is the collection account, neither planted IBAN').not.toContain(
    frick.iban.replace(/\s+/g, ''),
  );
  expect(frick.isPersonalIban, 'the collection account is no personal IBAN').toBe(false);
  expect(frick.remittanceInfo, 'the collection account carries a remittance info').toBeTruthy();

  // The wallet does not take that answer as Bank Frick (readPersonalIbanAnswer): step 1 asks to acknowledge it, the
  // transfer stays closed, and no switch to the legacy Yapeal IBAN is offered.
  const acknowledge = buy.getByTestId('wallet-buy-personal-iban');
  await expect(acknowledge).toContainText('could not be verified', { timeout: 60_000 });
  await expect(buy.getByTestId('wallet-buy-primary')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Show legacy Yapeal IBAN' })).toHaveCount(0);

  // "Continue without personal IBAN": a new quote asked without a provider selector, which the API answers with the
  // planted personal IBAN; its transfer and its confirmation.
  const plainQuote = waitForExactQuote(page, (body) => chfOnly(body) && body.personalIbanProvider === undefined);
  await buy.getByRole('button', { name: 'Continue without personal IBAN' }).click();
  const plain = await plainQuote;
  // Without a selector the API answers the account's active receiving personal IBAN of the currency: the planted Bank
  // Frick row (see the comment of this function).
  expect(plain.id, 'a quote of its own').not.toBe(frick.id);
  expect(plain.currency.name).toBe('CHF');
  expect(plain.iban.replace(/\s+/g, ''), 'the quote without a selector names the planted Frick IBAN').toBe(frickIban);
  expect(plain.isPersonalIban, 'the planted row is a personal IBAN').toBe(true);
  const transfer = walletPage(page, 'Transfer');
  await expect(buy.getByTestId('wallet-buy-primary')).toBeEnabled({ timeout: 60_000 });
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(frickIban));
  // The answer names the planted row as Bank Frick's, held by DFX AG, with the quote's reference as its remittance info
  // (the API's personal IBAN answer, buy.service.ts:850-856 and :562). The wallet shows it as the API answered it and
  // offers no collection IBAN of its own in its place (REVIEW.md, "The app holds no authority"; owner decision of
  // 2026-12-23).
  expect(plain.bank, 'the planted row is a Bank Frick IBAN').toBe('Bank Frick');
  expect(plain.name, 'the account holder of a Bank Frick personal IBAN').toBe('DFX AG');
  expect(plain.remittanceInfo, 'the personal IBAN answer carries a remittance info').toBeTruthy();
  const remittance = plain.remittanceInfo as string;
  await expect(transfer.getByTestId('wallet-buy-remittance')).toContainText(remittance);
  await expect(transfer.getByTestId('wallet-buy-instruction')).toContainText('The remittance info is important.');
  // The quote was asked without a provider: the wallet offers no switch of the provider for it (readPersonalIbanAnswer).
  await expect(transfer.getByRole('button', { name: 'Show legacy Yapeal IBAN' })).toHaveCount(0);
  // The QR code of the personal IBAN is the API's own Swiss QR bill of this quote.
  if (plain.paymentRequest) await expect(transfer.getByRole('button', { name: 'QR Code' })).toBeVisible();

  // Next to that personal IBAN (held by DFX, with a remittance info) the API names the shared collection account and its
  // own payment request (resolveCollectionAlternative of buy.service.ts). The wallet offers exactly that account as the
  // app's buy page does: its IBAN, BIC and bank with the same remittance info, and a second click leads back.
  const collection = plain.collectionAccount;
  expect(collection, 'the API names the collection account next to the personal IBAN').toBeTruthy();
  const account = collection as NonNullable<BuyOffer['collectionAccount']>;
  expect(account.iban.replace(/\s+/g, ''), 'the collection account is another account').not.toBe(frickIban);
  await transfer.getByRole('button', { name: 'Show collection IBAN' }).click();
  // The transfer of exactly this quote (its id first: another quote after Back ends the case here) on the collection
  // account: its IBAN, BIC, bank, the same remittance info, and the QR code of its own payment request (none without).
  const expectCollection = async () => {
    await expect(transfer.getByTestId('wallet-buy-details'), 'the same quote').toHaveAttribute(
      'data-quote-id',
      String(plain.id),
    );
    await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(account.iban.replace(/\s+/g, '')));
    await expect(transfer.getByTestId('wallet-buy-bic')).toContainText(account.bic);
    if (account.bank) await expect(transfer.getByTestId('wallet-buy-bank')).toContainText(account.bank);
    await expect(transfer.getByTestId('wallet-buy-remittance')).toContainText(remittance);
    if (plain.collectionPaymentRequest) {
      await transfer.getByRole('button', { name: 'QR Code' }).click();
      await expect(transfer.getByTestId('wallet-buy-qr')).toHaveAttribute(
        'data-qr-value',
        plain.collectionPaymentRequest,
      );
      await transfer.getByRole('button', { name: 'Details' }).click();
    } else {
      await expect(
        transfer.getByRole('button', { name: 'QR Code' }),
        'no QR view without its payment request',
      ).toHaveCount(0);
    }
  };
  await expectCollection();
  // The choice belongs to the held transfer: Back by the arrow of the title bar, then Continue to transfer, opens the
  // same quote again on the collection account (the customer may have paid to it).
  await transfer.getByRole('button', { name: 'Back' }).click();
  await expect(buy.getByTestId('wallet-buy-primary')).toBeEnabled({ timeout: 30_000 });
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  await expectCollection();
  await transfer.getByRole('button', { name: 'Show personal IBAN' }).click();
  await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(frickIban));

  // "I have transferred" confirms exactly that quote: one confirmation, of its id.
  const confirmations: string[] = [];
  const recordConfirmation = (request: Request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'PUT' && /^\/v1\/buy\/paymentInfos\/[^/]+\/confirm$/.test(path)) confirmations.push(path);
  };
  page.on('request', recordConfirmation);
  const confirmed = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/v1/buy/paymentInfos/${plain.id}/confirm` &&
      response.request().method() === 'PUT',
    { timeout: 30_000 },
  );
  await transfer.getByRole('button', { name: 'I have transferred' }).click();
  expect((await confirmed).ok(), 'the confirmation of the quote without a selector').toBe(true);
  page.off('request', recordConfirmation);
  expect(confirmations, 'exactly the quote shown is confirmed').toEqual([`/v1/buy/paymentInfos/${plain.id}/confirm`]);
  const request = await waitForRow<{ status: string; routeId: number }>(
    `SELECT status, "routeId" AS "routeId" FROM transaction_request WHERE id = $1 AND status = 'WaitingForPayment'`,
    [plain.id],
    20_000,
  );
  expect(request.routeId).toBe(plain.routeId);
}

/** The next exact-price answer of PUT /v1/buy/paymentInfos whose request matches `match`. */
function waitForExactQuote(
  page: Page,
  match: (body: QuoteRequest & { personalIbanProvider?: string }) => boolean,
): Promise<BuyOffer> {
  return page
    .waitForResponse(
      (response) => {
        const request = response.request();
        if (request.method() !== 'PUT' || new URL(response.url()).pathname !== '/v1/buy/paymentInfos') return false;
        const body = (request.postDataJSON() ?? {}) as QuoteRequest & { personalIbanProvider?: string };
        return body.exactPrice === true && match(body);
      },
      { timeout: 60_000 },
    )
    .then(async (response) => {
      expect(response.ok(), `exact quote: HTTP ${response.status()}`).toBe(true);
      return (await response.json()) as BuyOffer;
    });
}

/**
 * PW-TR-017: a link whose personal IBAN selector names no known provider (`?personal-iban=unknown`), entered as a link
 * (`enter`: a real navigation on the wallet's own origin, no pushState), and the wallet is opened again through the
 * page (the passkey login of the session kind); it stays on the link's address and signs in to DFX on its own. Every quote request is recorded from before
 * the navigation until after the answer to "Continue without personal IBAN": none before the click, the first after it
 * names no provider, and none names the unknown one. The wallet says the provider is not recognized; "Continue without
 * personal IBAN" asks the real API without a selector, and the transfer of its answer opens with IBAN and remittance
 * info. No answer is intercepted.
 */
export async function walletUnrecognizedProviderCase(
  page: Page,
  // `enter` goes to `/wallet/buy?personal-iban=unknown` by a real navigation (the wallet's own origin) and unlocks the
  // wallet through the page.
  { enter }: { enter: (path: string) => Promise<void> },
): Promise<void> {
  // Every quote request from before the link is entered until after the answer to "Continue without personal IBAN".
  const quotes: (QuoteRequest & { personalIbanProvider?: string })[] = [];
  const recordQuote = (request: Request) => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname === '/v1/buy/paymentInfos') {
      quotes.push((request.postDataJSON() ?? {}) as QuoteRequest & { personalIbanProvider?: string });
    }
  };
  page.on('request', recordQuote);
  // The link entered as a link: a real navigation, which closes the open wallet; it is unlocked again through the page
  // (the passkey login of the session kind), and opens on the same address, signed in to DFX on its own.
  await enter('/wallet/buy?personal-iban=unknown');
  await expect(page).toHaveURL(/\/wallet\/buy\?personal-iban=unknown(&|$)/, { timeout: 60_000 });
  const buy = walletPage(page, 'Buy');
  const notice = buy.getByTestId('wallet-buy-unrecognized');
  await expect(notice).toContainText('The requested personal IBAN provider is not recognized.', { timeout: 60_000 });
  await expect(buy.getByTestId('wallet-buy-primary')).toBeDisabled();
  // The selector is refused before any request: no quote, with or without a selector, up to the click.
  await page.waitForTimeout(2_000);
  expect(quotes, 'no quote before Continue without personal IBAN').toEqual([]);

  // Without the selector: the real API's quote, no provider in its request, and its transfer.
  const plain = waitForExactQuote(page, (body) => body.personalIbanProvider === undefined);
  await notice.getByRole('button', { name: 'Continue without personal IBAN' }).click();
  const offer = await plain;
  page.off('request', recordQuote);
  expect(quotes.length, 'quotes after the click').toBeGreaterThan(0);
  expect(quotes[0].personalIbanProvider, 'the first quote after the click names no provider').toBeUndefined();
  expect(
    quotes.filter((body) => body.personalIbanProvider === 'unknown'),
    'no quote of the whole recording names the unknown provider',
  ).toEqual([]);
  expect(offer.id, 'the quote has an id').toBeTruthy();
  expect(offer.iban, 'the quote names an IBAN').toBeTruthy();
  expect(offer.remittanceInfo, 'the quote names a remittance info').toBeTruthy();
  await expect(buy.getByTestId('wallet-buy-unrecognized')).toHaveCount(0);
  await expect(buy.getByTestId('wallet-buy-primary')).toBeEnabled({ timeout: 60_000 });
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  const transfer = walletPage(page, 'Transfer');
  await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(offer.iban.replace(/\s+/g, '')));
  await expect(transfer.getByTestId('wallet-buy-remittance')).toContainText(offer.remittanceInfo as string);
}

/**
 * PW-TR-018: the network goes away while the transfer is open, before "I have transferred". The wallet keeps the page in
 * place of its offline view (WalletBuyFlow's onHolding): the IBAN and remittance info of exactly that quote stay. Back
 * online, "I have transferred" confirms exactly that quote: the PUT goes to /v1/buy/paymentInfos/<id>/confirm with the
 * id of before, and the real API sets that request to wait for the payment. No answer is intercepted.
 */
export async function walletOfflineHeldTransferCase(
  page: Page,
  { openTile }: { openTile: () => Promise<void> },
): Promise<void> {
  const offer = await quoteInWallet(page, { open: openTile });
  const buy = walletPage(page, 'Buy');
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  const transfer = walletPage(page, 'Transfer');
  await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(offer.iban));
  await expect(transfer.getByTestId('wallet-buy-remittance')).toContainText(offer.remittanceInfo as string);

  const confirmPaths: string[] = [];
  const recordConfirm = (request: Request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'PUT' && /^\/v1\/buy\/paymentInfos\/[^/]+\/confirm$/.test(path)) confirmPaths.push(path);
  };
  page.on('request', recordConfirm);
  const context = page.context();
  await context.setOffline(true);
  try {
    // Offline: the same transfer stays in sight, the wallet's offline view does not replace it.
    await page.waitForTimeout(2_000);
    await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
    await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(offer.iban));
    await expect(transfer.getByTestId('wallet-buy-remittance')).toContainText(offer.remittanceInfo as string);
  } finally {
    await context.setOffline(false);
  }

  // Back online: "I have transferred" confirms the quote of before.
  const confirmPath = `/v1/buy/paymentInfos/${offer.id}/confirm`;
  const confirmed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === confirmPath && response.request().method() === 'PUT',
    { timeout: 30_000 },
  );
  await transfer.getByRole('button', { name: 'I have transferred' }).click();
  expect((await confirmed).ok(), 'the confirmation of the quote of before').toBe(true);
  page.off('request', recordConfirm);
  expect(confirmPaths, 'exactly the quote of before is confirmed').toEqual([confirmPath]);
  await expect(walletPage(page, 'Buy').getByText('Purchase confirmed', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  const request = await waitForRow<{ routeId: number }>(
    `SELECT "routeId" AS "routeId" FROM transaction_request WHERE id = $1 AND status = 'WaitingForPayment'`,
    [offer.id],
    20_000,
  );
  expect(request.routeId).toBe(offer.routeId);
}

/** The `setting` row the DFX API reads its switched-off processes from (a JSON array), re-read every 30 seconds. */
const DISABLED_PROCESS_SETTING = 'disabledProcess';
// The process of the buy (Process.BUY of src/shared/services/process.enum.ts in DFXswiss/backend).
const BUY_PROCESS = 'Buy';
const TRANSACTIONS_PAUSED_CODE = 'TRANSACTIONS_PAUSED';
/** Bound for one switch to reach the API: the 30-second re-read plus room for the request that observes it. */
const PROCESS_RESYNC_TIMEOUT_MS = 75_000;

async function readDisabledProcesses(): Promise<string | null> {
  const [row] = await queryRows<{ value: string }>(`SELECT value FROM setting WHERE key = $1`, [
    DISABLED_PROCESS_SETTING,
  ]);
  return row?.value ?? null;
}

async function writeDisabledProcesses(previous: string | null, pause: boolean): Promise<void> {
  if (!pause) {
    if (previous === null) await queryRows(`DELETE FROM setting WHERE key = $1`, [DISABLED_PROCESS_SETTING]);
    else await queryRows(`UPDATE setting SET value = $1 WHERE key = $2`, [previous, DISABLED_PROCESS_SETTING]);
    return;
  }
  const listed: unknown = previous ? JSON.parse(previous) : [];
  if (!Array.isArray(listed)) throw new Error(`setting ${DISABLED_PROCESS_SETTING} is not a JSON array: ${previous}`);
  const paused = JSON.stringify([...listed.filter((name) => name !== BUY_PROCESS), BUY_PROCESS]);
  await queryRows(
    `INSERT INTO setting (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [DISABLED_PROCESS_SETTING, paused],
  );
}

/** Asks the API for the account's quote once: `paused` for 503 TRANSACTIONS_PAUSED, otherwise the status. */
async function buyQuoteAnswer(jwt: string, body: unknown): Promise<string> {
  let status = 0;
  const answer = await apiPut<unknown>('buy/paymentInfos', body, {
    jwt,
    expectOk: false,
    onStatus: (s) => (status = s),
  });
  const code = typeof answer === 'object' && answer !== null ? (answer as { code?: unknown }).code : undefined;
  return status === 503 && code === TRANSACTIONS_PAUSED_CODE ? 'paused' : `HTTP ${status}`;
}

/**
 * PW-TR-019: buying is paused while the transfer is open. The case gets a real quote and opens its transfer, then
 * switches the buy off for the whole API through its `disabledProcess` setting (the API answers the confirmation 503
 * TRANSACTIONS_PAUSED, CheckTransactionsAvailable(Process.BUY) of buy.controller.ts, before anything else) and waits
 * until the API answers a quote of the account paused. "I have transferred" then gets that 503: the page shows the
 * failure with exactly the API's message, never "Result unknown". The `finally` switches the buy on again and waits until
 * a quote of the account is answered with success (2xx), so no later case meets the pause. The spec file of this case runs serially.
 */
export async function walletPausedConfirmationCase(
  page: Page,
  { openTile }: { openTile: () => Promise<void> },
): Promise<void> {
  const quoteBody = page
    .waitForRequest(
      (request) =>
        request.method() === 'PUT' &&
        new URL(request.url()).pathname === '/v1/buy/paymentInfos' &&
        (request.postDataJSON() as QuoteRequest | null)?.exactPrice === true,
      { timeout: 60_000 },
    )
    .then((request) => request.postDataJSON() as Record<string, unknown>);
  const offer = await quoteInWallet(page, { open: openTile });
  const probe = { ...(await quoteBody), exactPrice: false };
  const buy = walletPage(page, 'Buy');
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  const transfer = walletPage(page, 'Transfer');
  await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(offer.iban));
  const jwt = (await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))) as string;
  expect(jwt, 'the DFX session of the wallet').toBeTruthy();

  const previous = await readDisabledProcesses();
  try {
    await writeDisabledProcesses(previous, true);
    await expect
      .poll(() => buyQuoteAnswer(jwt, probe), {
        timeout: PROCESS_RESYNC_TIMEOUT_MS,
        intervals: [2000],
        message: 'PUT /v1/buy/paymentInfos must answer paused once the API has re-read the setting',
      })
      .toBe('paused');

    const confirmPath = `/v1/buy/paymentInfos/${offer.id}/confirm`;
    const answered = page.waitForResponse(
      (response) => new URL(response.url()).pathname === confirmPath && response.request().method() === 'PUT',
      { timeout: 30_000 },
    );
    await transfer.getByRole('button', { name: 'I have transferred' }).click();
    const answer = await answered;
    expect(answer.status(), 'the answer while the buy is paused').toBe(503);
    const body = (await answer.json()) as { code?: string; message?: string };
    expect(body.code).toBe(TRANSACTIONS_PAUSED_CODE);
    expect(body.message, "the API's message").toBeTruthy();
    await expect(transfer.getByTestId('wallet-buy-confirm-error')).toHaveText(body.message as string, {
      timeout: 30_000,
    });
    await expect(transfer.getByTestId('wallet-buy-unknown')).toHaveCount(0);
    await expect(transfer.getByTestId('wallet-buy-transferred')).toHaveText('I have transferred');
  } finally {
    await writeDisabledProcesses(previous, false);
    await expect
      .poll(() => buyQuoteAnswer(jwt, probe), {
        timeout: PROCESS_RESYNC_TIMEOUT_MS,
        intervals: [2000],
        message: 'PUT /v1/buy/paymentInfos must answer with success (2xx) once the setting is restored',
      })
      // Only a successful quote shows that the buy runs again: any other answer (a 500 among them) keeps waiting.
      .toMatch(/^HTTP 2\d\d$/);
  }
}

/**
 * Opens the wallet's DFX account for a bank purchase, as no public endpoint can: KYC level 50, personal data, a
 * deposit limit and an IBAN (TEST_IBAN, invented per run). `reopen` then starts the DFX session again (a reload and the
 * sign-in of the session kind), so the app loads the new state. Returns the account's user data id.
 */
export async function makeBuyReady(page: Page, address: string, reopen: () => Promise<void>): Promise<number> {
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
  await createBankAccount(jwt as string, { iban: TEST_IBAN, label: 'Wallet buy BA' });
  await reopen();
  return user.userDataId;
}
