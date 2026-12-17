import { expect, type Page, type Response } from '@playwright/test';
import { queryRows, waitForRow } from './db';
import { createBankAccount, ensurePersonalDataComplete, TEST_IBAN, trackRow } from './factories';
import { walletPage } from './passkey-wallet';

/**
 * The passkey wallet's own bank purchase on /wallet/buy (switch walletBuyFlow) against the real DFX API of the stack,
 * shared by every case that buys through it (passkey-wallet.spec.ts, passkey-password-wallet.spec.ts,
 * passkey-business-history-cases.spec.ts): the amount, the bank transfer of exactly the quote the API answered, and
 * the confirmation of that quote.
 */

/** The answer of PUT /v1/buy/paymentInfos as the cases read it. */
export interface BuyOffer {
  id: number;
  routeId: number;
  amount: number;
  currency: { name: string };
  iban: string;
  bic?: string;
  remittanceInfo?: string;
  paymentRequest?: string;
  estimatedAmount: number;
  exchangeRate: number;
  fees: { total: number; dfx: number; network: number };
  exactPrice: boolean;
  isValid: boolean;
  error?: string;
  provisionalApproval?: boolean;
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
): Promise<BuyOffer> {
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
  expect(Number(offer.amount)).toBe(amount);
  return offer;
}

/**
 * Step 2 and the confirmation of `offer`: the transfer shows its amount, IBAN and remittance info (each required),
 * "I have transferred" confirms exactly that quote (PUT /v1/buy/paymentInfos/<id>/confirm), and the API keeps it
 * waiting for the payment on the route of the quote itself (its `routeId`), for the wallet's login address on its
 * chain. Ends on the confirmation.
 */
export async function transferAndConfirm(
  page: Page,
  offer: BuyOffer,
  address: string,
  onTransfer?: () => Promise<void>,
): Promise<void> {
  const quoted = walletPage(page, 'Buy');
  await expect(quoted.getByTestId('wallet-buy-received')).toHaveText(shownCrypto(offer.estimatedAmount));
  await expect(quoted.getByTestId('wallet-buy-primary')).toBeEnabled();
  await quoted.getByRole('button', { name: 'Continue to transfer' }).click();

  const transfer = walletPage(page, 'Transfer');
  expect(offer.iban, 'the quote names an IBAN').toBeTruthy();
  expect(offer.remittanceInfo, 'the quote names a remittance info').toBeTruthy();
  await expect(transfer.getByTestId('wallet-buy-amount')).toContainText(Number(offer.amount).toFixed(2));
  await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(offer.iban));
  await expect(transfer.getByTestId('wallet-buy-remittance')).toContainText(offer.remittanceInfo as string);
  if (onTransfer) await onTransfer();

  const confirmed = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/v1/buy/paymentInfos/${offer.id}/confirm` &&
      response.request().method() === 'PUT',
    { timeout: 30_000 },
  );
  await transfer.getByRole('button', { name: 'I have transferred' }).click();
  expect((await confirmed).ok(), 'the confirmation of the quote shown').toBe(true);
  const done = walletPage(page, 'Buy');
  await expect(done.getByText('Purchase confirmed', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(done.getByText('Waiting for the payment')).toBeVisible();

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
 * The cases of the wallet's bank purchase that every session kind runs alike (a PRF wallet in passkey-wallet.spec.ts,
 * a password wallet in passkey-password-wallet.spec.ts), on a new account whose wallet is open:
 * - verification first: the new account's quote asks for KYC; the page explains it without a way into the app (no
 *   button in the notice, the main button off, no navigation to /kyc, /profile or /support), owner decision of
 *   2026-12-17;
 * - with the account made ready for a purchase (makeBuyReady, `reopen` per session kind): EUR, its fees in the details,
 *   and its transfer as a GiroCode the app draws; then CHF, its transfer with the Swiss QR bill of the API's answer, and
 *   the confirmation of exactly that quote (transferAndConfirm).
 * `openReceive` opens the Receive page from the desk.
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
    await walletPage(page, 'Receive').getByRole('button', { name: 'Bank purchase' }).click({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 60_000 });
  };
  const buy = walletPage(page, 'Buy');

  // Verification first, explained in the wallet.
  await openTile();
  const kyc = buy.getByTestId('wallet-buy-kyc');
  await expect(kyc).toBeVisible({ timeout: 60_000 });
  await expect(kyc.getByRole('button')).toHaveCount(0);
  await expect(buy.getByTestId('wallet-buy-primary')).toHaveText('Continue to transfer');
  await expect(buy.getByTestId('wallet-buy-primary')).toBeDisabled();
  await buy.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
  expect(exits, 'the wallet opens no page of the app').toEqual([]);

  await makeBuyReady(page, address, reopen);

  // EUR: the fees of the exact quote in the details, and the transfer as the GiroCode the app draws.
  const eur = await quoteInWallet(page, { currency: 'EUR', open: openTile });
  await buy.getByRole('button', { name: /Exchange rate/ }).click();
  await expect(buy.getByTestId('wallet-trade-fees')).toContainText(`${Number(eur.fees.total)} EUR`);
  await expect(buy.getByTestId('wallet-trade-fees')).toContainText(`${Number(eur.fees.dfx)} EUR`);
  await buy.getByRole('button', { name: 'Continue to transfer' }).click();
  const transfer = walletPage(page, 'Transfer');
  await expect(transfer.getByTestId('wallet-buy-iban')).toContainText(shownIban(eur.iban));
  await transfer.getByRole('button', { name: 'QR Code' }).click();
  await expect(transfer.getByTestId('wallet-buy-qr').locator('svg')).toBeVisible();
  await expect(transfer.getByTestId('wallet-buy-qr').getByRole('img', { name: 'Swiss QR Bill' })).toHaveCount(0);
  await transfer.getByRole('button', { name: 'Back' }).click();

  // CHF: the Swiss QR bill exactly as the API answered it, then the confirmation of exactly that quote.
  const chf = await quoteInWallet(page, { currency: 'CHF' });
  await transferAndConfirm(page, chf, address, async () => {
    const qrTransfer = walletPage(page, 'Transfer');
    await qrTransfer.getByRole('button', { name: 'QR Code' }).click();
    const qr = qrTransfer.getByTestId('wallet-buy-qr');
    expect(chf.paymentRequest, 'the CHF quote carries its QR bill').toBeTruthy();
    if ((chf.paymentRequest as string).trimStart().startsWith('<svg')) {
      await expect(qr.getByRole('img', { name: 'Swiss QR Bill' })).toHaveAttribute(
        'src',
        `data:image/svg+xml;utf8,${encodeURIComponent(chf.paymentRequest as string)}`,
      );
    } else {
      await expect(qr.locator('svg')).toBeVisible();
    }
    await qrTransfer.getByRole('button', { name: 'Details' }).click();
  });
  expect(exits, 'the wallet opens no page of the app').toEqual([]);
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
