import { createHash, randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import {
  addSpecialExternalAccount,
  apiGet,
  apiPost,
  autofill,
  blockedBankIban,
  expect,
  openScreen,
  queryOne,
  queryRows,
  required,
  test,
} from './fixtures';
import {
  createUser,
  createBankAccount,
  createBuy,
  createTransaction,
  cleanupCreatedData,
  syntheticSwissIban,
  TEST_IBAN,
} from './fixtures/factories';

const ACTION_SECRET = 'ab'.repeat(32);

async function seedActionSecret(uid: string, secret = ACTION_SECRET): Promise<void> {
  const actionSecretHash = createHash('sha256').update(secret).digest('hex');
  await queryRows(`UPDATE transaction SET "actionSecretHash" = $1 WHERE uid = $2`, [actionSecretHash, uid]);
}

// A pending bank buy whose payer IBAN is `iban`: createTransaction writes the shared TEST_IBAN as the payer, and a case
// that lists its payer IBAN must not list that one.
async function pendingBuyPaidFrom(tag: string, iban: string) {
  const user = await createUser({ tag, kycLevel: 30, completePersonalData: true });
  const tx = await createTransaction({
    state: 'pending_buy',
    tag,
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 187,
    inputAsset: 'CHF',
  });
  await queryRows(`UPDATE bank_tx SET iban = $1 WHERE id = $2`, [iban, required(tx.bankTxId, 'bankTxId')]);
  await seedActionSecret(tx.uid);
  return tx;
}

// The guest refund of a payer IBAN the API refuses: the API offers no refund target for it, so the form asks for an IBAN,
// and the customer enters the payer IBAN.
async function requestRefundTo(page: Page, uid: string, iban: string): Promise<void> {
  await page.context().clearCookies();
  await page.goto(`/tx/${uid}/${ACTION_SECRET}/refund`);
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Transaction refund', { exact: true })).toBeVisible();

  const ibanInput = page.getByPlaceholder('XX XXXX XXXX XXXX XXXX X');
  await expect(ibanInput, 'the API offers no refund target for a refused payer IBAN').toBeVisible();
  await ibanInput.fill(iban);
  await page.locator('input[placeholder="John Doe"]').fill('Test User');
  await page.locator('input[name="street"]').fill('Bahnhofstrasse');
  await page.locator('input[name="house-number"]').fill('1');
  await page.locator('input[name="zip"]').fill('8001');
  await page.locator('input[name="city"]').fill('Zurich');
  await page.locator('input[name="country"]').fill('Switzerland');
  await page.getByText('Transaction refund', { exact: true }).click();

  const submit = page.getByRole('button', { name: /Confirm refund|Request refund/ });
  await expect(submit).toBeEnabled();
  await submit.click();
}

async function expectNoChargeback(buyCryptoId: number | undefined): Promise<void> {
  const row = await queryOne<{
    chargebackAmount: string | number | null;
    chargebackIban: string | null;
    chargebackAllowedDateUser: string | Date | null;
  }>(`SELECT "chargebackAmount", "chargebackIban", "chargebackAllowedDateUser" FROM buy_crypto WHERE id = $1`, [
    required(buyCryptoId, 'buyCryptoId'),
  ]);
  expect(row?.chargebackAmount).toBeNull();
  expect(row?.chargebackIban).toBeNull();
  expect(row?.chargebackAllowedDateUser).toBeNull();
}

test.describe.configure({ mode: 'serial' });

test.afterAll(async () => {
  await cleanupCreatedData();
});

// ---------------------------------------------------------------------------
// Access control (representative for all /tx* routes)
// ---------------------------------------------------------------------------

// /tx without a session: shared/account-signed-out.spec.ts.

// ---------------------------------------------------------------------------
// /tx — list view
// ---------------------------------------------------------------------------

test('empty transaction list shows "No transactions found"', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-list-empty',
    kycLevel: 30,
    completePersonalData: true,
  });

  await openScreen(page, '/tx', user.jwt);

  await expect(page.getByRole('heading', { name: 'Your Transactions', exact: true })).toBeVisible();
  await expect(page.getByText('No transactions found', { exact: true })).toBeVisible();
});

test('transaction list shows buy and sell rows with expected labels and amounts', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-list-rows',
    kycLevel: 30,
    completePersonalData: true,
  });

  const buy = await createTransaction({
    state: 'completed_buy',
    tag: 'tx-list-buy',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 111,
    inputAsset: 'CHF',
  });
  const sell = await createTransaction({
    state: 'pending_sell',
    tag: 'tx-list-sell',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 222,
  });
  const secondAsset = await queryOne<{ id: number }>(
    `SELECT id FROM asset WHERE buyable = true AND blockchain != 'Ethereum' ORDER BY id ASC LIMIT 1`,
  );
  const secondBuy = await createBuy(user.jwt, {
    assetId: required(secondAsset, 'seed must provide a buyable non-Ethereum asset').id,
  });
  const pendingBuy = await createTransaction({
    state: 'pending_buy',
    tag: 'tx-list-pending',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 333,
    inputAsset: 'CHF',
    buyId: secondBuy.buyId,
  });

  // Deterministic sort: newest first by "created"
  const now = Date.now();
  await queryRows(`UPDATE transaction SET "created" = $1 WHERE id = $2`, [
    new Date(now).toISOString(),
    buy.transactionId,
  ]);
  await queryRows(`UPDATE transaction SET "created" = $1 WHERE id = $2`, [
    new Date(now - 60 * 60 * 1000).toISOString(),
    sell.transactionId,
  ]);
  await queryRows(`UPDATE transaction SET "created" = $1 WHERE id = $2`, [
    new Date(now - 2 * 60 * 60 * 1000).toISOString(),
    pendingBuy.transactionId,
  ]);

  await openScreen(page, '/tx', user.jwt);

  await expect(page.getByRole('heading', { name: 'Your Transactions', exact: true })).toBeVisible();

  // Row title containers use this exact class combo (transaction.screen.tsx StyledCollapsible
  // titleContent) and are siblings, not nested inside each other -- unlike a bare `div` filter,
  // which also matches enclosing list/date-group containers and can hand back type/status text
  // belonging to a different transaction than the one identified by amount+asset.
  const buyRow = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: '111' })
    .filter({ hasText: 'CHF' })
    .first();
  await expect(buyRow).toBeVisible();
  await expect(buyRow.getByText('Buy', { exact: true }).first()).toBeVisible();
  await expect(buyRow.getByText('Completed', { exact: true }).first()).toBeVisible();

  const sellRow = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: '222' })
    .filter({ hasText: 'ETH' })
    .first();
  await expect(sellRow).toBeVisible();
  await expect(sellRow.getByText('Sell', { exact: true }).first()).toBeVisible();
  await expect(sellRow.getByText('DFX check pending', { exact: true }).first()).toBeVisible();

  const pendingRow = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: '333' })
    .filter({ hasText: 'CHF' })
    .first();
  await expect(pendingRow).toBeVisible();
  await expect(pendingRow.getByText('Buy', { exact: true }).first()).toBeVisible();
  await expect(pendingRow.getByText('DFX check pending', { exact: true }).first()).toBeVisible();

  // Newest-first order: 111 (buy) before 222 (sell) before 333 (pending)
  const listText = await page.locator('body').innerText();
  const idx111 = listText.indexOf('111');
  const idx222 = listText.indexOf('222');
  const idx333 = listText.indexOf('333');
  expect(idx111).toBeGreaterThan(-1);
  expect(idx222).toBeGreaterThan(-1);
  expect(idx333).toBeGreaterThan(-1);
  expect(idx111).toBeLessThan(idx222);
  expect(idx222).toBeLessThan(idx333);
});

test("transaction list does not show another user's transactions", async ({ page }) => {
  const owner = await createUser({
    tag: 'tx-list-owner',
    kycLevel: 30,
    completePersonalData: true,
  });
  const stranger = await createUser({
    tag: 'tx-list-stranger',
    kycLevel: 30,
    completePersonalData: true,
  });

  await createTransaction({
    state: 'completed_buy',
    tag: 'tx-list-secret',
    userId: owner.userId,
    userDataId: owner.userDataId,
    jwt: owner.jwt,
    amount: 555,
    inputAsset: 'CHF',
  });

  await openScreen(page, '/tx', stranger.jwt);

  await expect(page.getByRole('heading', { name: 'Your Transactions', exact: true })).toBeVisible();
  await expect(page.getByText('555', { exact: false })).toHaveCount(0);
  await expect(page.getByText('No transactions found', { exact: true })).toBeVisible();
});

// Minimal valid-looking PDF bytes as base64 for the fulfilled invoice PUT body.
// The suite only needs the frontend to accept { pdfData }; it does not render the PDF.
const MINIMAL_PDF_B64 = Buffer.from('%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');

test('Open invoice is shown on a completed CHF buy and hidden on pending buy and sell', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-list-invoice-vis',
    kycLevel: 30,
    completePersonalData: true,
  });

  await createTransaction({
    state: 'completed_buy',
    tag: 'tx-inv-vis-done',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 701,
    inputAsset: 'CHF',
  });
  const secondAsset = await queryOne<{ id: number }>(
    `SELECT id FROM asset WHERE buyable = true AND blockchain != 'Ethereum' ORDER BY id ASC LIMIT 1`,
  );
  const secondBuy = await createBuy(user.jwt, {
    assetId: required(secondAsset, 'seed must provide a buyable non-Ethereum asset').id,
  });
  await createTransaction({
    state: 'pending_buy',
    tag: 'tx-inv-vis-pend',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 702,
    inputAsset: 'CHF',
    buyId: secondBuy.buyId,
  });
  await createTransaction({
    state: 'pending_sell',
    tag: 'tx-inv-vis-sell',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 703,
  });

  await openScreen(page, '/tx', user.jwt);

  const completedRow = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: '701' })
    .filter({ hasText: 'CHF' })
    .first();
  const pendingBuyRow = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: '702' })
    .filter({ hasText: 'CHF' })
    .first();
  const sellRow = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: '703' })
    .filter({ hasText: 'ETH' })
    .first();

  // Expand completed buy → Open invoice must be available.
  await completedRow.click();
  await expect(page.getByRole('button', { name: 'Open invoice' })).toBeVisible();
  // Collapse so pending/sell expanded content is the only place a button could appear.
  await completedRow.click();

  // Pending buy: no Open invoice.
  await pendingBuyRow.click();
  await expect(page.getByRole('button', { name: 'Open invoice' })).toHaveCount(0);
  await pendingBuyRow.click();

  // Sell: no Open invoice.
  await sellRow.click();
  await expect(page.getByRole('button', { name: 'Open invoice' })).toHaveCount(0);
});

test('Open invoice on a waiting-for-payment CHF buy: quote remittance matches buy.bankUsage and the invoice PUT returns a PDF', async ({
  page,
}) => {
  const user = await createUser({
    tag: 'tx-list-invoice-wfp',
    kycLevel: 50,
    completePersonalData: true,
  });
  const tx = await createTransaction({
    state: 'waiting_for_payment_buy',
    tag: 'tx-inv-wfp',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 761,
    inputAsset: 'CHF',
  });

  // loc does not issue a personal IBAN, so the quote uses the collection account and stores
  // neither bankId nor virtualIbanId — IBAN identity between quote and invoice is not checkable.
  const quoteRemittance = required(tx.remittanceInfo, 'quote must return remittanceInfo');
  const buyId = required(tx.buyId, 'waiting-for-payment buy must return buyId');
  const buyRow = required(
    await queryOne<{ bankUsage: string }>(`SELECT "bankUsage" AS "bankUsage" FROM buy WHERE id = $1`, [buyId]),
    'buy route must exist for the quote',
  );
  expect(buyRow.bankUsage).toBe(quoteRemittance);

  await openScreen(page, '/tx', user.jwt);

  const waitingRow = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: '761' })
    .filter({ hasText: 'CHF' })
    .first();
  await expect(waitingRow).toBeVisible();
  await expect(waitingRow.getByText('Waiting for payment', { exact: true }).first()).toBeVisible();

  await waitingRow.click();
  const openInvoice = page.getByRole('button', { name: 'Open invoice' });
  await expect(openInvoice).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open receipt' })).toHaveCount(0);

  const invoicePath = `/v1/transaction/${tx.uid}/invoice`;
  const invoiceResponsePromise = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && r.url().includes(invoicePath),
  );
  const popupPromise = page.waitForEvent('popup');
  await openInvoice.click();
  const popup = await popupPromise;

  expect(popup.url()).toMatch(/about:blank|blob:/);

  const invoiceResponse = await invoiceResponsePromise;
  const invoiceBody = (await invoiceResponse.json().catch(() => undefined)) as { pdfData?: unknown } | undefined;
  expect(
    invoiceResponse.status(),
    `PUT ${invoicePath} must succeed: HTTP ${invoiceResponse.status()} — ${JSON.stringify(invoiceBody)}`,
  ).toBe(200);
  expect(typeof invoiceBody?.pdfData).toBe('string');
  const pdfData = invoiceBody?.pdfData as string;
  expect(pdfData.length).toBeGreaterThan(0);
  expect(Buffer.from(pdfData, 'base64').toString('latin1').startsWith('%PDF')).toBe(true);
});

test('Open invoice click opens a tab before the invoice PUT returns', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-list-invoice-tab',
    kycLevel: 30,
    completePersonalData: true,
  });
  await createTransaction({
    state: 'completed_buy',
    tag: 'tx-inv-tab',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 711,
    inputAsset: 'CHF',
  });

  await openScreen(page, '/tx', user.jwt);

  // The invoice PUT is answered only once the tab is open: code that opens the tab after the answer never opens it.
  let answer: () => void = () => undefined;
  const isTabOpen = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/v1/transaction/*/invoice', async (route) => {
    await isTabOpen;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ pdfData: MINIMAL_PDF_B64 }),
    });
  });

  const buyRow = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: '711' })
    .filter({ hasText: 'CHF' })
    .first();
  await buyRow.click();

  const openInvoice = page.getByRole('button', { name: 'Open invoice' });
  await expect(openInvoice).toBeVisible();

  const answered = page.waitForResponse('**/v1/transaction/*/invoice');
  const popupPromise = page.waitForEvent('popup');
  await openInvoice.click();
  const popup = await popupPromise;

  expect(popup.url()).toMatch(/about:blank|blob:/);
  answer();
  await answered;
});

test('Open invoice error closes the reserved tab and shows the API message', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-list-invoice-err',
    kycLevel: 30,
    completePersonalData: true,
  });
  await createTransaction({
    state: 'completed_buy',
    tag: 'tx-inv-err',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 721,
    inputAsset: 'CHF',
  });

  await openScreen(page, '/tx', user.jwt);

  await page.route('**/v1/transaction/*/invoice', async (route) => {
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Missing invoice information' }),
    });
  });

  const buyRow = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: '721' })
    .filter({ hasText: 'CHF' })
    .first();
  await buyRow.click();

  const openInvoice = page.getByRole('button', { name: 'Open invoice' });
  await expect(openInvoice).toBeVisible();

  const popupPromise = page.waitForEvent('popup');
  await openInvoice.click();
  const popup = await popupPromise;

  // ErrorHint surfaces the API message (no data-testid on the real component).
  await expect(page.getByText('Missing invoice information', { exact: true })).toBeVisible();
  // Reserved tab is closed in the catch path (preview?.close()).
  await expect.poll(() => popup.isClosed()).toBe(true);
});

test('Open receipt click opens a tab before the receipt request returns', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-list-receipt-tab',
    kycLevel: 30,
    completePersonalData: true,
  });
  await createTransaction({
    state: 'completed_buy',
    tag: 'tx-rcpt-tab',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 731,
    inputAsset: 'CHF',
  });

  await openScreen(page, '/tx', user.jwt);

  // The receipt request is answered only once the tab is open: code that opens the tab after the answer never opens it.
  let answer: () => void = () => undefined;
  const isTabOpen = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/v1/transaction/*/receipt*', async (route) => {
    await isTabOpen;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ pdfData: MINIMAL_PDF_B64 }),
    });
  });

  const buyRow = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: '731' })
    .filter({ hasText: 'CHF' })
    .first();
  await buyRow.click();

  const openReceipt = page.getByRole('button', { name: 'Open receipt' });
  await expect(openReceipt).toBeVisible();

  const answered = page.waitForResponse('**/v1/transaction/*/receipt*');
  const popupPromise = page.waitForEvent('popup');
  await openReceipt.click();
  const popup = await popupPromise;

  expect(popup.url()).toMatch(/about:blank|blob:/);
  answer();
  await answered;
});

test('Open receipt error closes the reserved tab and shows the API message', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-list-receipt-err',
    kycLevel: 30,
    completePersonalData: true,
  });
  await createTransaction({
    state: 'completed_buy',
    tag: 'tx-rcpt-err',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 741,
    inputAsset: 'CHF',
  });

  await openScreen(page, '/tx', user.jwt);

  await page.route('**/v1/transaction/*/receipt*', async (route) => {
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Missing receipt information' }),
    });
  });

  const buyRow = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: '741' })
    .filter({ hasText: 'CHF' })
    .first();
  await buyRow.click();

  const openReceipt = page.getByRole('button', { name: 'Open receipt' });
  await expect(openReceipt).toBeVisible();

  const popupPromise = page.waitForEvent('popup');
  await openReceipt.click();
  const popup = await popupPromise;

  await expect(page.getByText('Missing receipt information', { exact: true })).toBeVisible();
  await expect.poll(() => popup.isClosed()).toBe(true);
});

// ---------------------------------------------------------------------------
// /tx/:id — detail / status view (uid)
// ---------------------------------------------------------------------------

test('transaction detail shows completed buy status fields', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-detail-buy',
    kycLevel: 30,
    completePersonalData: true,
  });
  const tx = await createTransaction({
    state: 'completed_buy',
    tag: 'tx-detail-buy',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 166,
    inputAsset: 'CHF',
  });

  await openScreen(page, `/tx/${tx.uid}`, user.jwt);

  await expect(page.getByText('Transaction status', { exact: true })).toBeVisible();
  await expect(page.getByText('ID', { exact: true })).toBeVisible();
  await expect(page.getByText(String(tx.transactionId), { exact: true })).toBeVisible();
  await expect(page.getByText('Type', { exact: true })).toBeVisible();
  await expect(page.getByText('Buy', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('State', { exact: true })).toBeVisible();
  await expect(page.getByText('Completed', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Input', { exact: true })).toBeVisible();
  await expect(page.getByText(/166.*CHF|CHF.*166/)).toBeVisible();
});

test('transaction detail shows pending sell status fields', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-detail-sell',
    kycLevel: 30,
    completePersonalData: true,
  });
  const tx = await createTransaction({
    state: 'pending_sell',
    tag: 'tx-detail-sell',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 177,
  });

  await openScreen(page, `/tx/${tx.uid}`, user.jwt);

  await expect(page.getByText('Transaction status', { exact: true })).toBeVisible();
  await expect(page.getByText('Sell', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('DFX check pending', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/177.*ETH|ETH.*177/)).toBeVisible();
});

test('unknown transaction uid shows ErrorHint with not-found message', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-detail-missing',
    kycLevel: 30,
    completePersonalData: true,
  });

  await openScreen(page, '/tx/T0000000000000000', user.jwt);

  await expect(
    page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText(/not found/i)).toBeVisible();
});

// ---------------------------------------------------------------------------
// /tx/:id/assign — list + inline assign form (numeric transaction id)
// ---------------------------------------------------------------------------

test('assign route opens list with unassigned row and assigns to single buy target', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-assign-ok',
    kycLevel: 30,
    completePersonalData: true,
  });
  const ba = await createBankAccount(user.jwt, { iban: syntheticSwissIban(), label: 'Assign IBAN' });
  const baRow = await queryOne<{ iban: string }>('SELECT iban FROM bank_data WHERE id = $1', [ba.bankAccountId]);
  // A verified bank account is the visitor's starting state; backend #6293 accepts only approved sender IBANs.
  await queryRows(`UPDATE bank_data SET approved = true, status = 'Completed' WHERE id = $1`, [ba.bankAccountId]);
  const buy = await createBuy(user.jwt);
  const unassigned = await createTransaction({
    state: 'bank_tx_only',
    tag: 'tx-assign-ok',
    userId: user.userId,
    userDataId: user.userDataId,
    amount: 444,
  });
  await queryRows(
    `UPDATE bank_tx SET "senderAccount" = $1, "txAmount" = $2, "txCurrency" = 'CHF', type = 'Unknown'
     WHERE id = $3`,
    [required(baRow, 'created bank_data row must exist').iban, 444, unassigned.bankTxId],
  );

  await openScreen(page, `/tx/${unassigned.transactionId}/assign`, user.jwt);

  await expect(page.getByRole('heading', { name: 'Your Transactions', exact: true })).toBeVisible();
  await expect(page.getByText('Unassigned', { exact: true }).first()).toBeVisible();
  await expect(page.locator('div').filter({ hasText: '444' }).filter({ hasText: 'CHF' }).first()).toBeVisible();

  // Single target auto-selects; dropdown is disabled — just submit
  const assignBtn = page.getByRole('button', { name: 'Assign transaction' });
  await expect(assignBtn).toBeVisible();
  await assignBtn.click();

  // DB: bank_tx becomes BuyCrypto; assignment creates buy_crypto linked to the buy route
  await expect
    .poll(async () => {
      const bankTxRow = await queryOne<{ type: string }>(`SELECT type FROM bank_tx WHERE id = $1`, [
        unassigned.bankTxId,
      ]);
      const buyCryptoRow = await queryOne<{ id: number; buyId: number | null }>(
        `SELECT id, "buyId" FROM buy_crypto WHERE "bankTxId" = $1`,
        [unassigned.bankTxId],
      );
      return { bankTxType: bankTxRow?.type ?? null, buyCryptoBuyId: buyCryptoRow?.buyId ?? null };
    })
    .toEqual({ bankTxType: 'BuyCrypto', buyCryptoBuyId: buy.buyId });
});

test('public uid assign route opens the guest assign form and assigns to the single buy target', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-assign-uid',
    kycLevel: 30,
    completePersonalData: true,
  });
  const ba = await createBankAccount(user.jwt, { iban: syntheticSwissIban(), label: 'Assign UID IBAN' });
  const baRow = await queryOne<{ iban: string }>('SELECT iban FROM bank_data WHERE id = $1', [ba.bankAccountId]);
  // A verified bank account is the visitor's starting state; backend #6293 accepts only approved sender IBANs.
  await queryRows(`UPDATE bank_data SET approved = true, status = 'Completed' WHERE id = $1`, [ba.bankAccountId]);
  const buy = await createBuy(user.jwt);
  const unassigned = await createTransaction({
    state: 'bank_tx_only',
    tag: 'tx-assign-uid',
    userId: user.userId,
    userDataId: user.userDataId,
    amount: 445,
  });
  await queryRows(
    `UPDATE bank_tx SET "senderAccount" = $1, "txAmount" = $2, "txCurrency" = 'CHF', type = 'Unknown'
     WHERE id = $3`,
    [required(baRow, 'created bank_data row must exist').iban, 445, unassigned.bankTxId],
  );
  await seedActionSecret(unassigned.uid);

  // Cover /tx/:id/:secret (status with action secret) before the unauthenticated guest assign form.
  await openScreen(page, `/tx/${unassigned.uid}/${ACTION_SECRET}`, user.jwt);
  await expect(page.getByRole('button', { name: 'Assign transaction' })).toBeVisible();

  await page.context().clearCookies();
  await page.goto(`/tx/${unassigned.uid}/${ACTION_SECRET}/assign`);
  await page.waitForLoadState('networkidle');

  // The screen title comes from useLayoutOptions and renders in the app bar as a plain element, not
  // as a heading, so getByRole('heading') never matches it - the other title assertions in this file
  // use getByText for the same reason.
  // first() is load-bearing: the submit button carries the same accessible name, so the exact text
  // locator matches the app-bar title and that button. It is safe because exact matching resolves to
  // the *smallest* element whose text is exactly this string - a wrapping container is never the
  // smallest match, so ancestors stay out of the set. The app bar precedes the form, so first() is
  // the title.
  // 'Your Transactions' is a real in-page heading (see the list tests above), so the negative
  // assertion below stays role-based and keeps its meaning.
  await expect(page.getByText('Assign transaction', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your Transactions', exact: true })).not.toBeVisible();

  const assignBtn = page.getByRole('button', { name: 'Assign transaction' });
  await expect(assignBtn).toBeVisible();
  await assignBtn.click();

  await expect(page).toHaveURL(new RegExp(`/tx/${unassigned.uid}$`));

  await expect
    .poll(async () => {
      const bankTxRow = await queryOne<{ type: string }>(`SELECT type FROM bank_tx WHERE id = $1`, [
        unassigned.bankTxId,
      ]);
      const buyCryptoRow = await queryOne<{ id: number; buyId: number | null }>(
        `SELECT id, "buyId" FROM buy_crypto WHERE "bankTxId" = $1`,
        [unassigned.bankTxId],
      );
      return { bankTxType: bankTxRow?.type ?? null, buyCryptoBuyId: buyCryptoRow?.buyId ?? null };
    })
    .toEqual({ bankTxType: 'BuyCrypto', buyCryptoBuyId: buy.buyId });
});

test("assign route for another user's unassigned tx leaves list empty of that row and DB unchanged", async ({
  page,
}) => {
  const owner = await createUser({
    tag: 'tx-assign-owner',
    kycLevel: 30,
    completePersonalData: true,
  });
  const stranger = await createUser({
    tag: 'tx-assign-stranger',
    kycLevel: 30,
    completePersonalData: true,
  });
  const ba = await createBankAccount(owner.jwt, { iban: TEST_IBAN, label: 'Owner IBAN' });
  const baRow = await queryOne<{ iban: string }>('SELECT iban FROM bank_data WHERE id = $1', [ba.bankAccountId]);
  await createBuy(owner.jwt);
  const unassigned = await createTransaction({
    state: 'bank_tx_only',
    tag: 'tx-assign-foreign',
    userId: owner.userId,
    userDataId: owner.userDataId,
    amount: 445,
  });
  await queryRows(
    `UPDATE bank_tx SET "senderAccount" = $1, "txAmount" = $2, "txCurrency" = 'CHF', type = 'Unknown'
     WHERE id = $3`,
    [required(baRow, 'created bank_data row must exist').iban, 445, unassigned.bankTxId],
  );

  const before = await queryOne<{ type: string }>(`SELECT type FROM bank_tx WHERE id = $1`, [unassigned.bankTxId]);

  await openScreen(page, `/tx/${unassigned.transactionId}/assign`, stranger.jwt);

  // Still the ordinary list; no crash; stranger cannot see the owner's unassigned row
  await expect(page.getByRole('heading', { name: 'Your Transactions', exact: true })).toBeVisible();
  await expect(page.getByText('445', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Assign transaction' })).toHaveCount(0);

  const after = await queryOne<{ type: string }>(`SELECT type FROM bank_tx WHERE id = $1`, [unassigned.bankTxId]);
  expect(after).toEqual(before);
  expect(after?.type).toBe('Unknown');

  const buyCryptoAfter = await queryOne<{ id: number }>(`SELECT id FROM buy_crypto WHERE "bankTxId" = $1`, [
    unassigned.bankTxId,
  ]);
  expect(buyCryptoAfter).toBeUndefined();
});

// ---------------------------------------------------------------------------
// /tx/:id/refund — refund form (uid)
// ---------------------------------------------------------------------------

// The refund screen opens on either an action secret or a session (transaction.screen.tsx:
// `isRefund = ... && (hasActionSecret || isLoggedIn)`). Every other refund test below takes the
// guest path with a secret, so without this one the logged-in half of that condition is untested
// and /tx/:id/refund - claimed in the route registry - is never opened.
test('logged-in refund route opens the refund form without an action secret', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-refund-session',
    kycLevel: 30,
    completePersonalData: true,
  });
  const tx = await createTransaction({
    state: 'pending_buy',
    tag: 'tx-refund-session',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 189,
    inputAsset: 'CHF',
  });

  await openScreen(page, `/tx/${tx.uid}/refund`, user.jwt);

  await expect(page.getByText('Transaction refund', { exact: true })).toBeVisible();
  await expect(page.locator('input[name="street"]')).toBeVisible();
});

test('pending buy refund form submits and writes chargeback columns', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-refund-ok',
    kycLevel: 30,
    completePersonalData: true,
  });
  const tx = await createTransaction({
    state: 'pending_buy',
    tag: 'tx-refund-ok',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 188,
    inputAsset: 'CHF',
  });
  await seedActionSecret(tx.uid);

  await page.context().clearCookies();
  await page.goto(`/tx/${tx.uid}/${ACTION_SECRET}/refund`);
  await page.waitForLoadState('networkidle');

  await expect(page.getByText('Transaction refund', { exact: true })).toBeVisible();

  await page.locator('input[name="street"]').fill('Bahnhofstrasse');
  await page.locator('input[name="house-number"]').fill('1');
  await page.locator('input[name="zip"]').fill('8001');
  await page.locator('input[name="city"]').fill('Zurich');
  await page.locator('input[name="country"]').fill('Switzerland');
  await page.getByText('Transaction refund', { exact: true }).click();

  const nameInput = page.locator('input[placeholder="John Doe"]');
  if ((await nameInput.count()) === 1) {
    await nameInput.fill('Test User');
  }

  const submit = page.getByRole('button', { name: /Confirm refund|Request refund/ });
  await expect(submit).toBeEnabled();
  await submit.click();

  await expect(page).toHaveURL(new RegExp(`/tx/${tx.uid}$`));
  expect(new URL(page.url()).pathname).toBe(`/tx/${tx.uid}`);

  await expect
    .poll(async () => {
      const row = await queryOne<{
        chargebackAmount: string | number | null;
        chargebackIban: string | null;
        chargebackAllowedDateUser: string | Date | null;
      }>(
        `SELECT "chargebackAmount", "chargebackIban", "chargebackAllowedDateUser"
         FROM buy_crypto WHERE id = $1`,
        [tx.buyCryptoId],
      );
      if (!row) return null;
      return {
        amountPositive: row.chargebackAmount != null && Number(row.chargebackAmount) > 0,
        hasIban: row.chargebackIban != null && row.chargebackIban.length > 0,
        hasAllowedDate: row.chargebackAllowedDateUser != null,
      };
    })
    .toEqual({ amountPositive: true, hasIban: true, hasAllowedDate: true });
});

// A browser fills the country in the language of its user (here German), without focusing the field: the form must
// take it as Switzerland, and the API must store CH in the creditor data of the refund.
test('refund form takes a country autofilled in German and stores CH', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-refund-autofill',
    kycLevel: 30,
    completePersonalData: true,
  });
  const tx = await createTransaction({
    state: 'pending_buy',
    tag: 'tx-refund-autofill',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 187,
    inputAsset: 'CHF',
  });
  await seedActionSecret(tx.uid);

  await page.context().clearCookies();
  await page.goto(`/tx/${tx.uid}/${ACTION_SECRET}/refund`);
  await page.waitForLoadState('networkidle');

  await expect(page.getByText('Transaction refund', { exact: true })).toBeVisible();

  await autofill(page.locator('input[name="street"]'), 'Bahnhofstrasse');
  await autofill(page.locator('input[name="house-number"]'), '1');
  await autofill(page.locator('input[name="zip"]'), '8001');
  await autofill(page.locator('input[name="city"]'), 'Zurich');
  await autofill(page.locator('input[name="country"]'), 'Schweiz');

  const nameInput = page.locator('input[placeholder="John Doe"]');
  if ((await nameInput.count()) === 1) {
    await autofill(nameInput, 'Test User');
  }

  const submit = page.getByRole('button', { name: /Confirm refund|Request refund/ });
  await expect(submit).toBeEnabled();
  await submit.click();

  await expect(page).toHaveURL(new RegExp(`/tx/${tx.uid}$`));
  await expect
    .poll(async () => {
      const row = await queryOne<{ chargebackCreditorData: string | null }>(
        `SELECT "chargebackCreditorData" FROM buy_crypto WHERE id = $1`,
        [tx.buyCryptoId],
      );
      return row?.chargebackCreditorData
        ? (JSON.parse(row.chargebackCreditorData) as { country?: string }).country
        : null;
    })
    .toBe('CH');
});

test('refund form with an unknown country names the reason on submit and leaves buy_crypto unchanged', async ({
  page,
}) => {
  const user = await createUser({
    tag: 'tx-refund-unknown-country',
    kycLevel: 30,
    completePersonalData: true,
  });
  const tx = await createTransaction({
    state: 'pending_buy',
    tag: 'tx-refund-unknown-country',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 186,
    inputAsset: 'CHF',
  });
  await seedActionSecret(tx.uid);

  await page.context().clearCookies();
  await page.goto(`/tx/${tx.uid}/${ACTION_SECRET}/refund`);
  await page.waitForLoadState('networkidle');

  await expect(page.getByText('Transaction refund', { exact: true })).toBeVisible();

  await page.locator('input[name="street"]').fill('Bahnhofstrasse');
  await page.locator('input[name="house-number"]').fill('1');
  await page.locator('input[name="zip"]').fill('8001');
  await page.locator('input[name="city"]').fill('Zurich');
  await autofill(page.locator('input[name="country"]'), 'Schwei');

  const nameInput = page.locator('input[placeholder="John Doe"]');
  if ((await nameInput.count()) === 1) {
    await nameInput.fill('Test User');
  }

  // the button stays enabled and reachable by keyboard; Enter on it validates instead of sending
  const submit = page.getByRole('button', { name: /Confirm refund|Request refund/ });
  await expect(submit).toBeEnabled();
  await submit.focus();
  await page.keyboard.press('Enter');

  await expect(page.getByText('Please complete the marked fields.', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/tx/${tx.uid}/${ACTION_SECRET}/refund$`));

  const row = await queryOne<{
    chargebackCreditorData: string | null;
    chargebackAllowedDateUser: string | Date | null;
  }>(`SELECT "chargebackCreditorData", "chargebackAllowedDateUser" FROM buy_crypto WHERE id = $1`, [tx.buyCryptoId]);
  expect(row?.chargebackCreditorData).toBeNull();
  expect(row?.chargebackAllowedDateUser).toBeNull();
});

test('refund form with invalid ZIP names the reason on submit and leaves buy_crypto unchanged', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-refund-zip',
    kycLevel: 30,
    completePersonalData: true,
  });
  const tx = await createTransaction({
    state: 'pending_buy',
    tag: 'tx-refund-zip',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 189,
    inputAsset: 'CHF',
  });
  await seedActionSecret(tx.uid);

  await page.context().clearCookies();
  await page.goto(`/tx/${tx.uid}/${ACTION_SECRET}/refund`);
  await page.waitForLoadState('networkidle');

  await expect(page.getByText('Transaction refund', { exact: true })).toBeVisible();

  await page.locator('input[name="street"]').fill('Bahnhofstrasse');
  await page.locator('input[name="house-number"]').fill('1');
  await page.locator('input[name="zip"]').fill('123456789'); // 9 chars > max 8
  await page.locator('input[name="city"]').fill('Zurich');
  await page.locator('input[name="country"]').fill('Switzerland');
  // The country's search list stays open over the submit button until the visitor clicks elsewhere.
  await page.getByText('Transaction refund', { exact: true }).click();

  const nameInput = page.locator('input[placeholder="John Doe"]');
  if ((await nameInput.count()) === 1) {
    await nameInput.fill('Test User');
  }

  // the button stays enabled; a click validates and names the reason instead of sending
  const submit = page.getByRole('button', { name: /Confirm refund|Request refund/ });
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByText('Please complete the marked fields.', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/tx/${tx.uid}/${ACTION_SECRET}/refund$`));

  const row = await queryOne<{
    chargebackAmount: string | number | null;
    chargebackIban: string | null;
    chargebackAllowedDateUser: string | Date | null;
  }>(
    `SELECT "chargebackAmount", "chargebackIban", "chargebackAllowedDateUser"
     FROM buy_crypto WHERE id = $1`,
    [tx.buyCryptoId],
  );
  expect(row?.chargebackAmount).toBeNull();
  expect(row?.chargebackIban).toBeNull();
  expect(row?.chargebackAllowedDateUser).toBeNull();
});

// The two refusals below carry the API's code (DFXswiss/backend#7039): the screen keeps the form and shows its own hint.
test('refund to a multi-account IBAN shows the personal-account hint and leaves buy_crypto unchanged', async ({
  page,
}) => {
  const iban = syntheticSwissIban();
  await addSpecialExternalAccount('MultiAccountIban', iban);
  const tx = await pendingBuyPaidFrom('tx-refund-multi', iban);

  await requestRefundTo(page, tx.uid, iban);

  await expect(
    page.getByText('This IBAN cannot be used for refunds. Please select a personal bank account.', { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.getByPlaceholder('XX XXXX XXXX XXXX XXXX X')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`/tx/${tx.uid}/${ACTION_SECRET}/refund`);
  await expectNoChargeback(tx.buyCryptoId);
});

test('refund to an IBAN of a blocked bank shows the blocked-bank hint and leaves buy_crypto unchanged', async ({
  page,
}) => {
  // Starting state: a fresh IBAN of a blocked bank (fixtures/special-accounts.ts).
  const iban = await blockedBankIban();
  const tx = await pendingBuyPaidFrom('tx-refund-bic', iban);

  await requestRefundTo(page, tx.uid, iban);

  await expect(
    page.getByText('This bank is not supported by DFX. Please use an account at a different bank.', { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.getByPlaceholder('XX XXXX XXXX XXXX XXXX X')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`/tx/${tx.uid}/${ACTION_SECRET}/refund`);
  await expectNoChargeback(tx.buyCryptoId);
});

test('completed buy is not refundable and shows ErrorHint with DB unchanged', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-refund-completed',
    kycLevel: 30,
    completePersonalData: true,
  });
  const tx = await createTransaction({
    state: 'completed_buy',
    tag: 'tx-refund-completed',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 190,
    inputAsset: 'CHF',
  });
  await seedActionSecret(tx.uid);

  await page.context().clearCookies();
  await page.goto(`/tx/${tx.uid}/${ACTION_SECRET}/refund`);
  await page.waitForLoadState('networkidle');

  await expect(
    page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.', {
      exact: true,
    }),
  ).toBeVisible();
  // Form must not render for non-refundable completed transactions
  await expect(page.locator('input[name="street"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Confirm refund|Request refund/ })).toHaveCount(0);

  const row = await queryOne<{
    chargebackAmount: string | number | null;
    chargebackIban: string | null;
    chargebackAllowedDateUser: string | Date | null;
  }>(
    `SELECT "chargebackAmount", "chargebackIban", "chargebackAllowedDateUser"
     FROM buy_crypto WHERE id = $1`,
    [tx.buyCryptoId],
  );
  expect(row?.chargebackAmount).toBeNull();
  expect(row?.chargebackIban).toBeNull();
  expect(row?.chargebackAllowedDateUser).toBeNull();
});

// The action secret opens the refund data and sets the refund target, and it does not expire. The API
// writes the reported route into its log in clear, so the error the guest sees must reach it without
// the secret: the route keeps the transaction and names the secret by its placeholder instead.
test('a failing guest refund link reports the error without the action secret', async ({ page }) => {
  const user = await createUser({
    tag: 'tx-refund-report',
    kycLevel: 30,
    completePersonalData: true,
  });
  const tx = await createTransaction({
    state: 'completed_buy',
    tag: 'tx-refund-report',
    userId: user.userId,
    userDataId: user.userDataId,
    jwt: user.jwt,
    amount: 190,
    inputAsset: 'CHF',
  });
  await seedActionSecret(tx.uid);

  await page.context().clearCookies();
  const report = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/v1/log/clientError'),
    { timeout: 20000 },
  );
  await page.goto(`/tx/${tx.uid}/${ACTION_SECRET}/refund`);

  await expect(
    page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.', {
      exact: true,
    }),
  ).toBeVisible();

  const response = await report;
  expect(response.ok()).toBe(true);
  const sent = response.request().postData() ?? '';
  expect(JSON.parse(sent).route).toBe(`/tx/${tx.uid}/:secret/refund`);
  expect(sent).not.toContain(ACTION_SECRET);
});

// ---------------------------------------------------------------------------
// /tx — Cointracking: the history API keys of the account (the DFX API's switch historyApiKeyList)
// ---------------------------------------------------------------------------

// The app keeps no switch of its own for the key list: it follows the DFX API's switch historyApiKeyList, which
// GET /v2/user reports as the capability canManageHistoryApiKeys (src/util/cointracking-key-list-capability.util.ts).
// Each case reads that capability of its own session from the harness's API at run time, records it on the case and
// runs only while the API reports it on; an API without the switch sends no capability, and the app then shows the
// single key as before, which the case "Cointracking without the key-list capability ..." below checks in every run.
async function skipUnlessKeyListOn(jwt: string): Promise<void> {
  const user = await apiGet<{ capabilities?: { canManageHistoryApiKeys?: unknown } }>('user', { jwt, version: 'v2' });
  const on = user.capabilities?.canManageHistoryApiKeys === true;
  test.info().annotations.push({ type: 'switch', description: `dfx-api:historyApiKeyList=${on ? 'on' : 'off'}` });
  test.skip(!on, 'the DFX API reports its switch historyApiKeyList off (capability canManageHistoryApiKeys)');
}

// An old key of a wallet address, as accounts from before 2022 hold one. No customer route creates such a key any more,
// so it is the visitor's starting state, written into the row of the address. Filter 009: buy and referral rewards.
async function seedWalletKey(userId: number): Promise<string> {
  const key = randomBytes(32).toString('hex');
  await queryRows(`UPDATE "user" SET "apiKeyCT" = $1, "apiFilterCT" = '009' WHERE id = $2`, [key, userId]);
  return key;
}

async function storedKeys(userId: number, userDataId: number) {
  const wallet = await queryOne<{ apiKeyCT: string | null }>(`SELECT "apiKeyCT" FROM "user" WHERE id = $1`, [userId]);
  const account = await queryOne<{ apiKeyCT: string | null }>(`SELECT "apiKeyCT" FROM user_data WHERE id = $1`, [
    userDataId,
  ]);
  return { wallet: wallet?.apiKeyCT ?? null, account: account?.apiKeyCT ?? null };
}

async function openCoinTracking(page: Page, jwt: string): Promise<void> {
  await openScreen(page, '/tx', jwt);
  await page.getByRole('button', { name: 'Cointracking', exact: true }).click();
  await expect(page.getByText('Cointracking Link (read rights)', { exact: true })).toBeVisible();
}

// The delete of the key whose heading is `heading`, then the confirmation.
async function deleteKey(page: Page, heading: string, message: RegExp): Promise<void> {
  const block = page
    .locator('div')
    .filter({ has: page.getByText(heading, { exact: true }) })
    .last();
  await block.getByRole('button', { name: 'Delete API key' }).click();
  await expect(page.getByText(message)).toBeVisible();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText(message)).toHaveCount(0);
}

test('Cointracking lists the account key and an old wallet key and deletes exactly the chosen one', async ({
  page,
}) => {
  const user = await createUser({ tag: 'tx-ct-keys', kycLevel: 30, completePersonalData: true });
  await skipUnlessKeyListOn(user.jwt);
  const walletKey = await seedWalletKey(user.userId);
  const accountKey = required(
    (await apiPost<{ key: string; secret: string }>('user/apiKey/CT', undefined, { jwt: user.jwt })).key,
    'POST user/apiKey/CT must return the new key',
  );

  await openCoinTracking(page, user.jwt);

  await expect(page.getByText('API key of your account', { exact: true })).toBeVisible();
  await expect(page.getByText('API key of a wallet', { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      'Keys of a wallet are old keys from before 2022. You can view and delete them, but not change them.',
    ),
  ).toBeVisible();
  await expect(page.getByText('Buy, Referral', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete API key' })).toHaveCount(2);
  // the account has a key: nothing to generate
  await expect(page.getByRole('button', { name: 'Generate API key' })).toHaveCount(0);

  await deleteKey(page, 'API key of a wallet', /delete the API key of the wallet/);

  await expect(page.getByText('API key of a wallet', { exact: true })).toHaveCount(0);
  await expect(page.getByText('API key of your account', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete API key' })).toHaveCount(1);
  // exactly the wallet key is gone; the account key is the one created before
  await expect.poll(() => storedKeys(user.userId, user.userDataId)).toEqual({ wallet: null, account: accountKey });
  expect(walletKey).not.toBe(accountKey);

  await deleteKey(page, 'API key of your account', /delete the API key of your account/);

  await expect(page.getByRole('button', { name: 'Delete API key' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Generate API key' })).toBeVisible();
  await expect.poll(() => storedKeys(user.userId, user.userDataId)).toEqual({ wallet: null, account: null });
});

test('Cointracking generates the account key beside an old wallet key once the wallet key is deleted', async ({
  page,
}) => {
  const user = await createUser({ tag: 'tx-ct-generate', kycLevel: 30, completePersonalData: true });
  await skipUnlessKeyListOn(user.jwt);
  await seedWalletKey(user.userId);

  await openCoinTracking(page, user.jwt);

  // the wallet key is the key of the signed-in address: no account key and nothing to generate yet
  await expect(page.getByText('API key of a wallet', { exact: true })).toBeVisible();
  await expect(page.getByText('API key of your account', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Generate API key' })).toHaveCount(0);

  await deleteKey(page, 'API key of a wallet', /delete the API key of the wallet/);
  await expect.poll(() => storedKeys(user.userId, user.userDataId)).toEqual({ wallet: null, account: null });

  await page.getByRole('button', { name: 'Generate API key' }).click();

  await expect(page.getByText('API key of your account', { exact: true })).toBeVisible();
  await expect(page.getByText('API secret', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete API key' })).toHaveCount(1);
  await expect.poll(async () => (await storedKeys(user.userId, user.userDataId)).account).not.toBeNull();
  expect((await storedKeys(user.userId, user.userDataId)).wallet).toBeNull();
});

// The one-key view runs while the API does not report the capability: an API that does not know the switch sends no
// canManageHistoryApiKeys, and the app treats that like the switch off (CONTRIBUTING.md, "No app pull request waits for
// the backend"). The harness's API takes the position of historyApiKeyList from its loc file (the backend's
// src/config/environments/*.ts), and unlike hardwareKeyLogin (api-switch-off) it honours no override for it (its
// src/config/service-switches.ts). So, whatever position the API runs with, the page receives every GET /v2/user answer
// of the real API without that one field, and every other request reaches the real API unchanged. The routes of the one-key view, POST and
// DELETE /v1/user/apiKey/CT, are not under the switch (the API's src/config/config.ts), so they act as with it off.
async function withoutKeyListCapability(page: Page): Promise<() => number> {
  let rewritten = 0;
  await page.route(
    (url) => url.pathname.endsWith('/v2/user'),
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      const json = (await response.json()) as { capabilities?: Record<string, unknown> };
      if (json.capabilities) delete json.capabilities.canManageHistoryApiKeys;
      rewritten++;
      return route.fulfill({ response, json });
    },
  );
  return () => rewritten;
}

// The one key the view shows, which blankedAddress may shorten to its start and its end.
function shownKey(page: Page, key: string) {
  return page.getByText(new RegExp(`^${key.slice(0, 8)}\\w*(\\.\\.\\.)?\\w*${key.slice(-3)}$`));
}

test('Cointracking without the key-list capability shows the one key, deletes it and generates a new one', async ({
  page,
}) => {
  const user = await createUser({ tag: 'tx-ct-single', kycLevel: 30, completePersonalData: true });
  const api = await apiGet<{ capabilities?: { canManageHistoryApiKeys?: unknown } }>('user', {
    jwt: user.jwt,
    version: 'v2',
  });
  const apiPosition = api.capabilities?.canManageHistoryApiKeys === true ? 'on' : 'off';
  test.info().annotations.push({
    type: 'switch',
    description: `dfx-api:historyApiKeyList=off (left out of GET /v2/user by the case; the API: ${apiPosition})`,
  });
  // The starting state: an old key of the signed-in address and a key of the account, created through the real API.
  const walletKey = await seedWalletKey(user.userId);
  const accountKey = required(
    (await apiPost<{ key: string; secret: string }>('user/apiKey/CT', undefined, { jwt: user.jwt })).key,
    'POST user/apiKey/CT must return the new key',
  );

  const rewritten = await withoutKeyListCapability(page);
  const listCalls: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.includes('/user/apiKeys/'))
      listCalls.push(`${request.method()} ${request.url()}`);
  });
  const deleteShown = () =>
    page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' && new URL(response.url()).pathname.endsWith('/v1/user/apiKey/CT'),
    );

  await openCoinTracking(page, user.jwt);
  expect(rewritten(), 'the page received GET /v2/user without the capability').toBeGreaterThan(0);

  // The one key of keyCT, the key the user answer shows: the account key with its delete; no list, nothing to generate.
  await expect(shownKey(page, accountKey)).toBeVisible();
  await expect(shownKey(page, walletKey)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete API key' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Generate API key' })).toHaveCount(0);
  await expect(page.getByText('API key of your account', { exact: true })).toHaveCount(0);
  await expect(page.getByText('API key of a wallet', { exact: true })).toHaveCount(0);
  await expect(page.getByText('API secret', { exact: true })).toHaveCount(0);

  // Delete without a choice: the real API deletes the key it showed, the account key; the user answer then shows the
  // key of the signed-in address.
  let deleted = deleteShown();
  await page.getByRole('button', { name: 'Delete API key' }).click();
  expect((await deleted).status()).toBe(200);
  await expect(shownKey(page, walletKey)).toBeVisible();
  await expect(shownKey(page, accountKey)).toHaveCount(0);
  await expect.poll(() => storedKeys(user.userId, user.userDataId)).toEqual({ wallet: walletKey, account: null });

  // The second delete clears the key of the signed-in address; nothing is left, so the view offers to generate.
  deleted = deleteShown();
  await page.getByRole('button', { name: 'Delete API key' }).click();
  expect((await deleted).status()).toBe(200);
  await expect(page.getByRole('button', { name: 'Generate API key' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete API key' })).toHaveCount(0);
  await expect.poll(() => storedKeys(user.userId, user.userDataId)).toEqual({ wallet: null, account: null });

  // Generate: the new account key shows in the one-key view with its one-time secret and its delete.
  await page.getByRole('button', { name: 'Generate API key' }).click();
  await expect(page.getByText('API secret', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete API key' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Generate API key' })).toHaveCount(0);
  await expect.poll(async () => (await storedKeys(user.userId, user.userDataId)).account).not.toBeNull();
  const stored = await storedKeys(user.userId, user.userDataId);
  expect(stored.wallet).toBeNull();
  const newKey = required(stored.account, 'the generated account key');
  expect(newKey).not.toBe(accountKey);
  await expect(shownKey(page, newKey)).toBeVisible();
  await expect(page.getByText('API key of your account', { exact: true })).toHaveCount(0);

  // Without the capability the app never asked for the list or a delete of exactly one key.
  expect(listCalls).toEqual([]);
});
