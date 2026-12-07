/**
 * /partner-dashboard — a company wallet signs the API challenge with its real ethers key and the
 * browser loads that wallet's customer payments from the real API and database.
 *
 * Preconditions written by SQL: this spec inserts its own company `wallet`, attaches only its two
 * factory-created customers through `user.walletId`, and writes payment starting rows because partner onboarding
 * and the bank/chain processing jobs are disabled in this stack. Isolated wallets cover the tenant boundary,
 * KycClientCompany role, exact fractional sums, every API-reachable client data guard, real API paging beyond 1,000
 * rows, and recovery from a real mapper failure. The session-expiry case temporarily writes the company address to
 * the `jwtAddressDenylist` setting and waits for the API cron to reject the real token. The injected EIP-1193 provider
 * stands in for the external browser-wallet extension.
 */

import type { Page } from '@playwright/test';
import { apiGet, expect, queryOne, queryRows, test, testWallet } from './fixtures';
import {
  cleanupCreatedData,
  createBuy,
  createCompletedBuyBatch,
  createTransaction,
  createUser,
  resizeCompletedBuyBatch,
  trackRow,
  untrackRow,
} from './fixtures/factories';
import { injectWallet, USER_REJECTION, type WalletAnswer, walletAnswers } from './fixtures/injected-wallet';

test.describe.configure({ mode: 'serial' });

const companyWallet = testWallet(900);
const unregisteredWallet = testWallet(901);
const otherPartnerWallet = testWallet(902);
const pagingPartnerWallet = testWallet(903);
const recoverableErrorPartnerWallet = testWallet(904);
const kycClientPartnerWallet = testWallet(905);
const completedSwapPartnerWallet = testWallet(907);
const fractionalPartnerWallet = testWallet(908);
const invalidAmountPartnerWallet = testWallet(909);
const amountLimitPartnerWallet = testWallet(910);
const stagnantPagePartnerWallet = testWallet(911);
const pageLimitPartnerWallet = testWallet(912);
const subMillisecondPartnerWallet = testWallet(913);
let partnerWalletId: number | undefined;
let otherPartnerWalletId: number | undefined;
let seededCustomers: Array<{ id: number; walletId: number | null }> = [];
let previousJwtAddressDenylist: string | null | undefined;

// Full-suite contention can push the 1,000-row response and aggregation past 15 seconds; cap them at 45 seconds.
const PAGED_PAYMENTS_LOAD_TIMEOUT_MS = 45_000;

const paymentsProbePath = `kyc/client/payments?${new URLSearchParams({
  from: '2026-01-01T00:00:00.000Z',
  to: '2026-12-31T23:59:59.999Z',
  limit: '1',
})}`;

async function paymentsStatus(token: string): Promise<number> {
  let status: number | undefined;
  await apiGet<unknown>(paymentsProbePath, {
    version: 'v2',
    jwt: token,
    expectOk: false,
    onStatus: (value) => {
      status = value;
    },
  });
  if (status === undefined) throw new Error('payments probe returned no HTTP status');
  return status;
}

async function denyCompanySession(): Promise<void> {
  if (previousJwtAddressDenylist === undefined) {
    const row = await queryOne<{ value: string }>(`SELECT value FROM setting WHERE key = 'jwtAddressDenylist'`);
    previousJwtAddressDenylist = row?.value ?? null;
  }
  await queryRows(
    `INSERT INTO setting (key, value) VALUES ('jwtAddressDenylist', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify([companyWallet.address.toLowerCase()])],
  );
}

async function restoreJwtAddressDenylist(): Promise<void> {
  if (previousJwtAddressDenylist === undefined) return;
  if (previousJwtAddressDenylist === null) {
    await queryRows(`DELETE FROM setting WHERE key = 'jwtAddressDenylist'`);
  } else {
    await queryRows(`UPDATE setting SET value = $1 WHERE key = 'jwtAddressDenylist'`, [previousJwtAddressDenylist]);
  }
  previousJwtAddressDenylist = undefined;
}

async function openWithWallet(
  page: Page,
  wallet = companyWallet,
  sign: () => WalletAnswer | undefined = () => undefined,
  signer = wallet,
): Promise<string[]> {
  const calls = await injectWallet(
    page,
    walletAnswers(signer, {
      connected: () => false,
      requestAccounts: () => ({ result: [wallet.address] }),
      sign,
    }),
  );
  await page.goto('/partner-dashboard');
  await expect(page.getByRole('button', { name: /sign in with wallet|mit wallet anmelden/i })).toBeVisible();
  return calls;
}

async function browserStorageContains(page: Page, value: string): Promise<boolean> {
  return page.evaluate((expected) => {
    const entries = [localStorage, sessionStorage]
      .flatMap((storage) =>
        Array.from({ length: storage.length }, (_, index) => {
          const key = storage.key(index);
          if (key === null) return [];
          const storedValue = storage.getItem(key);
          return storedValue === null ? [key] : [key, storedValue];
        }),
      )
      .flat();
    return entries.some((entry) => entry.includes(expected));
  }, value);
}

type BreakdownRowText = [label: string, amount: string, count: string];

async function breakdownRows(page: Page, testId: string): Promise<BreakdownRowText[]> {
  return page
    .getByTestId(testId)
    .getByTestId('bar-row')
    .evaluateAll((rows) =>
      rows.map((row): BreakdownRowText => {
        const label = row.querySelector(':scope > .partner-breakdown-line > span:first-child');
        const values = row.querySelectorAll(':scope > .partner-breakdown-line > .partner-breakdown-value > span');
        return [
          label?.textContent?.trim() ?? '',
          values[0]?.textContent?.trim() ?? '',
          values[1]?.textContent?.trim() ?? '',
        ];
      }),
    );
}

function weekLabel(date: Date): string {
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const weekday = new Date(day).getUTCDay();
  const monday = day - ((weekday + 6) % 7) * 86_400_000;
  const sunday = monday + 7 * 86_400_000 - 1;
  const format = new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return `${format.format(new Date(monday))} – ${format.format(new Date(sunday))}`;
}

async function signIn(page: Page, wallet = companyWallet): Promise<{ accessToken: string; calls: string[] }> {
  const calls = await openWithWallet(page, wallet);
  const responsePromise = page.waitForResponse(
    (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/v1/auth/signIn',
  );
  await page.getByRole('button', { name: /sign in with wallet|mit wallet anmelden/i }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(201);
  const { accessToken } = (await response.json()) as { accessToken?: string };
  if (!accessToken) throw new Error('company sign-in returned no accessToken');
  await expect(page.getByTestId('partner-dashboard-root')).toBeVisible();
  return { accessToken, calls };
}

interface DedicatedPartner {
  wallet: ReturnType<typeof testWallet>;
  walletId: number;
  customerId: number;
  customerDataId: number;
  customerJwt: string;
  previousWalletId: number;
}

async function createDedicatedPartner(
  wallet: ReturnType<typeof testWallet>,
  tag: string,
  isKycClient = false,
): Promise<DedicatedPartner> {
  const customer = await createUser({ tag, kycLevel: 30 });
  const original = await queryOne<{ walletId: number | null }>(
    `SELECT "walletId" AS "walletId" FROM "user" WHERE id = $1`,
    [customer.userId],
  );
  if (original?.walletId == null) throw new Error(`${tag} customer has no source wallet`);

  const inserted = await queryOne<{ id: number }>(
    `INSERT INTO wallet (name, address, "isKycClient", "amlRules", "exceptAmlRules", "autoTradeApproval")
     SELECT $1, $2, $3, "amlRules", "exceptAmlRules", "autoTradeApproval"
     FROM wallet WHERE id = $4
     RETURNING id`,
    [`e2e-${tag}`, wallet.address, isKycClient, original.walletId],
  );
  if (!inserted) throw new Error(`${tag} partner wallet could not be inserted`);
  trackRow('wallet', inserted.id);
  await queryRows(`UPDATE "user" SET "walletId" = $1 WHERE id = $2`, [inserted.id, customer.userId]);

  return {
    wallet,
    walletId: inserted.id,
    customerId: customer.userId,
    customerDataId: customer.userDataId,
    customerJwt: customer.jwt,
    previousWalletId: original.walletId,
  };
}

async function cleanupDedicatedPartner(partner: DedicatedPartner): Promise<void> {
  await queryRows(`UPDATE "user" SET "walletId" = $1 WHERE id = $2`, [partner.previousWalletId, partner.customerId]);
  await queryRows(`DELETE FROM wallet WHERE id = $1`, [partner.walletId]);
  untrackRow('wallet', partner.walletId);
}

async function repairAndRetry(
  page: Page,
  repair: () => Promise<void>,
  transactions: RegExp,
  volume: RegExp,
  timeout = PAGED_PAYMENTS_LOAD_TIMEOUT_MS,
): Promise<void> {
  await expect(page.getByTestId('dashboard-error')).toBeVisible({ timeout });
  const retry = page.getByRole('button', { name: /try again|wiederholen/i });
  await expect(retry).toBeVisible();
  await repair();
  const recoveredPayments = page.waitForResponse(
    (response) => response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments',
  );
  await retry.click();
  expect((await recoveredPayments).status()).toBe(200);
  await page.getByTestId('lang-en').click();
  await expect(page.getByTestId('kpi-transactions')).toHaveText(transactions, { timeout });
  await expect(page.getByTestId('kpi-volume')).toHaveText(volume, { timeout });
}

test.describe('Partner Wallets dashboard', () => {
  test.beforeAll(async () => {
    const chfCustomer = await createUser({ tag: 'partner-dashboard-chf', kycLevel: 30 });
    const eurCustomer = await createUser({ tag: 'partner-dashboard-eur', kycLevel: 30 });
    const otherPartnerCustomer = await createUser({ tag: 'partner-dashboard-other-tenant', kycLevel: 30 });
    seededCustomers = await queryRows<{ id: number; walletId: number | null }>(
      `SELECT id, "walletId" AS "walletId" FROM "user" WHERE id = ANY($1::int[]) ORDER BY id`,
      [[chfCustomer.userId, eurCustomer.userId, otherPartnerCustomer.userId]],
    );
    if (seededCustomers.length !== 3 || seededCustomers.some(({ walletId }) => walletId === null)) {
      throw new Error('partner dashboard customers do not all have source wallets');
    }

    const wallet = await queryOne<{ id: number }>(
      `INSERT INTO wallet (name, address, "isKycClient", "amlRules", "exceptAmlRules", "autoTradeApproval")
       SELECT $1, $2, false, "amlRules", "exceptAmlRules", "autoTradeApproval"
       FROM wallet WHERE id = $3
       RETURNING id`,
      ['e2e-partner-dashboard', companyWallet.address, seededCustomers[0].walletId],
    );
    if (!wallet) throw new Error('partner dashboard wallet could not be inserted');
    partnerWalletId = wallet.id;

    const otherWallet = await queryOne<{ id: number }>(
      `INSERT INTO wallet (name, address, "isKycClient", "amlRules", "exceptAmlRules", "autoTradeApproval")
       SELECT $1, $2, false, "amlRules", "exceptAmlRules", "autoTradeApproval"
       FROM wallet WHERE id = $3
       RETURNING id`,
      ['e2e-partner-dashboard-other-tenant', otherPartnerWallet.address, seededCustomers[2].walletId],
    );
    if (!otherWallet) throw new Error('other partner dashboard wallet could not be inserted');
    otherPartnerWalletId = otherWallet.id;

    await queryRows(`UPDATE "user" SET "walletId" = $1 WHERE id = ANY($2::int[])`, [
      partnerWalletId,
      [chfCustomer.userId, eurCustomer.userId],
    ]);
    await queryRows(`UPDATE "user" SET "walletId" = $1 WHERE id = $2`, [
      otherPartnerWalletId,
      otherPartnerCustomer.userId,
    ]);

    const chfTransaction = await createTransaction({
      tag: 'partner-dashboard-chf',
      state: 'completed_buy',
      userId: chfCustomer.userId,
      userDataId: chfCustomer.userDataId,
      jwt: chfCustomer.jwt,
      amount: 1250,
      inputAsset: 'CHF',
    });
    if (chfTransaction.buyId === undefined) throw new Error('partner CHF buy route was not inserted');
    const chfSell = await createTransaction({
      tag: 'partner-dashboard-chf-sell',
      state: 'completed_sell',
      userId: chfCustomer.userId,
      userDataId: chfCustomer.userDataId,
      jwt: chfCustomer.jwt,
      amount: 0.5,
      inputAsset: 'ETH',
      sellOutputFiat: 'CHF',
    });
    if (chfSell.sellId === undefined) throw new Error('partner CHF sell route was not inserted');
    await createTransaction({
      tag: 'partner-dashboard-chf-pending',
      state: 'pending_sell',
      userId: chfCustomer.userId,
      userDataId: chfCustomer.userDataId,
      jwt: chfCustomer.jwt,
      amount: 0.25,
      inputAsset: 'ETH',
      sellId: chfSell.sellId,
    });
    const olderTransaction = await createTransaction({
      tag: 'partner-dashboard-chf-older',
      state: 'completed_buy',
      userId: chfCustomer.userId,
      userDataId: chfCustomer.userDataId,
      jwt: chfCustomer.jwt,
      amount: 375,
      inputAsset: 'CHF',
      buyId: chfTransaction.buyId,
    });
    if (olderTransaction.transactionId === undefined) throw new Error('older partner transaction was not inserted');
    await queryRows(
      `UPDATE transaction
       SET created = NOW() - INTERVAL '180 days',
           "eventDate" = NOW() - INTERVAL '180 days',
           "outputDate" = NOW() - INTERVAL '180 days'
       WHERE id = $1`,
      [olderTransaction.transactionId],
    );

    await createTransaction({
      tag: 'partner-dashboard-eur',
      state: 'completed_buy',
      userId: eurCustomer.userId,
      userDataId: eurCustomer.userDataId,
      jwt: eurCustomer.jwt,
      amount: 980,
      inputAsset: 'EUR',
    });
    await createTransaction({
      tag: 'partner-dashboard-other-tenant',
      state: 'completed_buy',
      userId: otherPartnerCustomer.userId,
      userDataId: otherPartnerCustomer.userDataId,
      jwt: otherPartnerCustomer.jwt,
      amount: 7777,
      inputAsset: 'USD',
    });
  });

  test.afterAll(async () => {
    try {
      await restoreJwtAddressDenylist();
      for (const customer of seededCustomers) {
        await queryRows(`UPDATE "user" SET "walletId" = $1 WHERE id = $2`, [customer.walletId, customer.id]);
      }
      if (partnerWalletId !== undefined) await queryRows(`DELETE FROM wallet WHERE id = $1`, [partnerWalletId]);
      if (otherPartnerWalletId !== undefined) {
        await queryRows(`DELETE FROM wallet WHERE id = $1`, [otherPartnerWalletId]);
      }
    } finally {
      await cleanupCreatedData();
    }
  });

  test('signs in with the company key and shows the exact seeded CHF payments without storing the JWT', async ({
    page,
  }) => {
    const paymentsResponse = page.waitForResponse(
      (response) => response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments',
    );
    const { accessToken, calls } = await signIn(page);
    const apiPayments = (await (await paymentsResponse).json()) as Array<Record<string, unknown>>;
    const englishTitle = 'Non-Custodial Partner Program';
    const germanTitle = 'Non-Custodial Partnerprogramm';
    await page.getByTestId('lang-de').click();
    await expect(page.getByText(germanTitle, { exact: true })).toHaveCount(2);
    await expect(page.getByText(englishTitle, { exact: true })).toHaveCount(0);
    await page.getByTestId('lang-en').click();
    const matchingTitles = page.getByText(englishTitle, { exact: true });
    await expect(matchingTitles).toHaveCount(2);
    await expect(matchingTitles.first()).toBeVisible();
    await expect(page.getByRole('heading', { name: englishTitle, exact: true })).toBeVisible();
    await expect(page.getByText(germanTitle, { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*3/u);
    await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*1,750\.00 CHF/u);
    await expect(page.getByTestId('kpi-avg')).toHaveText(/Average transaction volume\s*875\.00 CHF/u);
    await expect(page.getByTestId('kpi-active-users')).toHaveCount(0);
    expect(apiPayments.some(({ state }) => state !== 'Completed')).toBe(true);
    expect(
      apiPayments.some(({ inputAmount, inputAsset }) => Number(inputAmount) === 7777 || inputAsset === 'USD'),
    ).toBe(false);
    await expect(page.getByTestId('bars-fiat')).not.toContainText('USD');
    await expect(page.getByTestId('bars-fiat')).not.toContainText('7,777');
    const completedBuy = apiPayments.find(({ state, type }) => state === 'Completed' && type === 'Buy');
    const completedSell = apiPayments.find(({ state, type }) => state === 'Completed' && type === 'Sell');
    if (!completedBuy || !completedSell) throw new Error('seeded completed buy and sell were not returned');
    const buyAsset = `${String(completedBuy.outputAsset)} (${String(completedBuy.outputBlockchain)})`;
    const sellAsset = `${String(completedSell.inputAsset)} (${String(completedSell.inputBlockchain)})`;
    const buyBlockchain = String(completedBuy.outputBlockchain);
    const sellBlockchain = String(completedSell.inputBlockchain);
    const expectedAssetRows: BreakdownRowText[] =
      buyAsset === sellAsset
        ? [[buyAsset, '1,750.00 CHF', '(3)']]
        : [
            [buyAsset, '1,250.00 CHF', '(2)'],
            [sellAsset, '500.00 CHF', '(1)'],
          ];
    const expectedBlockchainRows: BreakdownRowText[] =
      buyBlockchain === sellBlockchain
        ? [[buyBlockchain, '1,750.00 CHF', '(3)']]
        : [
            [buyBlockchain, '1,250.00 CHF', '(2)'],
            [sellBlockchain, '500.00 CHF', '(1)'],
          ];
    expect(await breakdownRows(page, 'bars-assets')).toEqual(expectedAssetRows);
    expect(await breakdownRows(page, 'bars-fiat')).toEqual([
      ['CHF', '1,750.00 CHF', '(2)'],
      ['EUR', '980.00 EUR', '(1)'],
    ]);
    expect(await breakdownRows(page, 'bars-blockchains')).toEqual(expectedBlockchainRows);
    expect(await breakdownRows(page, 'bars-payment-methods')).toEqual([['Bank transfer', '1,750.00 CHF', '(3)']]);
    expect(calls).toContain('personal_sign');

    const probeKey = 'e2e-partner-token-probe';
    await page.evaluate(({ key, token }) => sessionStorage.setItem(key, JSON.stringify({ token })), {
      key: probeKey,
      token: accessToken,
    });
    expect(await browserStorageContains(page, accessToken)).toBe(true);
    await page.evaluate((key) => sessionStorage.removeItem(key), probeKey);
    expect(await browserStorageContains(page, accessToken)).toBe(false);
  });

  test('switches to the exact EUR money while keeping the transaction count', async ({ page }) => {
    await signIn(page);
    await page.getByTestId('lang-en').click();
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*3/u);
    await page.getByTestId('currency-eur').click();
    await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*980\.00 EUR/u);
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*3/u);
  });

  test('reloads a narrower period and excludes the older seeded payment', async ({ page }) => {
    await signIn(page);
    await page.getByTestId('lang-en').click();
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*3/u);

    const yearRequest = page.waitForResponse(
      (response) => response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments',
    );
    await page.getByTestId('period-365').click();
    const yearFrom = new URL((await yearRequest).url()).searchParams.get('from');
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*4/u);
    await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*2,125\.00 CHF/u);

    const quarterRequest = page.waitForResponse(
      (response) => response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments',
    );
    await page.getByTestId('period-90').click();
    const quarterFrom = new URL((await quarterRequest).url()).searchParams.get('from');
    if (!yearFrom || !quarterFrom) throw new Error('period request did not include a from parameter');
    expect(new Date(quarterFrom).getTime()).toBeGreaterThan(new Date(yearFrom).getTime());
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*3/u);
    await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*1,750\.00 CHF/u);
  });

  test('groups real payments by month, switches to transactions and expands their data table', async ({ page }) => {
    await signIn(page);
    await page.getByTestId('lang-en').click();
    await page.getByTestId('granularity-month').click();
    await expect(page.getByTestId('granularity-month')).toHaveAttribute('aria-pressed', 'true');

    const chart = page.getByTestId('partner-metric-chart');
    await chart.getByRole('tab', { name: 'Transactions' }).click();
    await expect(chart.getByRole('heading', { name: 'Transaction history' })).toBeVisible();
    await chart.getByRole('button', { name: 'Show as table' }).click();
    const table = chart.getByRole('table', { name: 'Transaction history' });
    await expect(table).toBeVisible();
    const values = await table
      .locator('tbody tr')
      .evaluateAll((rows) =>
        rows.map((row) => Array.from(row.querySelectorAll('td'), (cell) => cell.textContent?.trim() ?? '')),
      );
    expect(values).toContainEqual(['2', '1', '0', '3']);
  });

  test('groups seeded payments on both sides of an ISO-week boundary into their exact weeks', async ({ page }) => {
    const partner = await createDedicatedPartner(testWallet(906), 'partner-dashboard-week-boundary');
    try {
      const boundary = await queryOne<{ monday: Date }>(
        `SELECT date_trunc('week', NOW()) - INTERVAL '7 days' AS monday`,
      );
      if (!boundary) throw new Error('week boundary query returned no row');
      const sunday = new Date(boundary.monday.getTime() - 60 * 60 * 1000);
      const monday = new Date(boundary.monday.getTime() + 60 * 60 * 1000);
      const first = await createTransaction({
        tag: 'partner-dashboard-week-sunday',
        state: 'completed_buy',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        amount: 111,
        inputAsset: 'CHF',
      });
      const second = await createTransaction({
        tag: 'partner-dashboard-week-monday',
        state: 'completed_buy',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        amount: 222,
        inputAsset: 'CHF',
        buyId: first.buyId,
      });
      if (first.transactionId === undefined || second.transactionId === undefined) {
        throw new Error('week-boundary transactions were not inserted');
      }
      await queryRows(`UPDATE transaction SET created = $1, "eventDate" = $1, "outputDate" = $1 WHERE id = $2`, [
        sunday,
        first.transactionId,
      ]);
      await queryRows(`UPDATE transaction SET created = $1, "eventDate" = $1, "outputDate" = $1 WHERE id = $2`, [
        monday,
        second.transactionId,
      ]);

      await signIn(page, partner.wallet);
      await page.getByTestId('lang-en').click();
      await page.getByTestId('granularity-week').click();
      await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*2/u);
      await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*333\.00 CHF/u);
      await expect(page.getByTestId('granularity-week')).toHaveAttribute('aria-pressed', 'true');
      const chart = page.getByTestId('partner-metric-chart');
      await chart.getByRole('button', { name: 'Show as table' }).click();
      const table = chart.getByRole('table', { name: 'Volume over time' });
      await expect(table).toBeVisible();
      const rows = await table
        .locator('tbody tr')
        .evaluateAll((elements) =>
          elements.map((row) => Array.from(row.querySelectorAll('th, td'), (cell) => cell.textContent?.trim() ?? '')),
        );
      const nonZeroRows = rows.filter(([, buy, sell]) => buy !== '0 CHF' || sell !== '0 CHF');
      expect(nonZeroRows).toEqual([
        [weekLabel(sunday), '111 CHF', '0 CHF'],
        [weekLabel(monday), '222 CHF', '0 CHF'],
      ]);
      const total = nonZeroRows.reduce(
        (sum, [, buy, sell]) => sum + Number.parseFloat(buy) + Number.parseFloat(sell),
        0,
      );
      expect(total).toBe(333);
    } finally {
      await cleanupDedicatedPartner(partner);
    }
  });

  test('adds fractional payment amounts exactly before displaying the total and average', async ({ page }) => {
    const partner = await createDedicatedPartner(fractionalPartnerWallet, 'partner-dashboard-fractions');
    try {
      const first = await createTransaction({
        tag: 'partner-dashboard-fraction-one',
        state: 'completed_buy',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        amount: 0.1,
        inputAsset: 'CHF',
      });
      await createTransaction({
        tag: 'partner-dashboard-fraction-two',
        state: 'completed_buy',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        buyId: first.buyId,
        amount: 0.2,
        inputAsset: 'CHF',
      });
      await createTransaction({
        tag: 'partner-dashboard-fraction-three',
        state: 'completed_buy',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        buyId: first.buyId,
        amount: 0.015,
        inputAsset: 'CHF',
      });

      await signIn(page, partner.wallet);
      await page.getByTestId('lang-en').click();
      await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*3/u);
      await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*0\.32 CHF/u);
      await expect(page.getByTestId('kpi-avg')).toHaveText(/Average transaction volume\s*0\.11 CHF/u);
    } finally {
      await cleanupDedicatedPartner(partner);
    }
  });

  test('recovers when a completed payment has a negative fiat amount', async ({ page }) => {
    const partner = await createDedicatedPartner(invalidAmountPartnerWallet, 'partner-dashboard-invalid-amount');
    try {
      const malformed = await createTransaction({
        tag: 'partner-dashboard-invalid-amount',
        state: 'completed_buy',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        amount: -1,
        inputAsset: 'CHF',
      });
      if (
        malformed.buyCryptoId === undefined ||
        malformed.transactionId === undefined ||
        malformed.bankTxId === undefined
      ) {
        throw new Error('invalid-amount payment rows were not inserted');
      }
      const paymentsResponse = page.waitForResponse(
        (response) => response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments',
      );
      await signIn(page, partner.wallet);
      const apiPayments = (await (await paymentsResponse).json()) as Array<{ inputAmount?: unknown }>;
      expect(apiPayments.some(({ inputAmount }) => Number(inputAmount) === -1)).toBe(true);

      await repairAndRetry(
        page,
        async () => {
          await queryRows(
            `UPDATE buy_crypto
             SET "inputAmount" = 321, "inputReferenceAmount" = 321, "amountInChf" = 321, "amountInEur" = 321
             WHERE id = $1`,
            [malformed.buyCryptoId],
          );
          await queryRows(`UPDATE bank_tx SET amount = 321 WHERE id = $1`, [malformed.bankTxId]);
          await queryRows(`UPDATE transaction SET "amountInChf" = 321 WHERE id = $1`, [malformed.transactionId]);
        },
        /Transactions\s*1/u,
        /Total volume\s*321\.00 CHF/u,
      );
    } finally {
      await cleanupDedicatedPartner(partner);
    }
  });

  test('recovers when one fiat currency exceeds the safe display range', async ({ page }) => {
    const partner = await createDedicatedPartner(amountLimitPartnerWallet, 'partner-dashboard-amount-limit');
    try {
      const aboveLimit = await createTransaction({
        tag: 'partner-dashboard-amount-limit',
        state: 'completed_buy',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        amount: Number.MAX_SAFE_INTEGER / 100 + 1,
        inputAsset: 'CHF',
      });
      if (
        aboveLimit.buyCryptoId === undefined ||
        aboveLimit.transactionId === undefined ||
        aboveLimit.bankTxId === undefined
      ) {
        throw new Error('amount-limit payment rows were not inserted');
      }
      const initialPayments = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/v2/kyc/client/payments',
      );
      await signIn(page, partner.wallet);
      const initialResponse = await initialPayments;
      expect(initialResponse.status()).toBe(200);
      const apiPayments = (await initialResponse.json()) as Array<{ inputAmount?: unknown; inputAsset?: unknown }>;
      expect(
        apiPayments.some(
          ({ inputAmount, inputAsset }) => inputAsset === 'CHF' && Number(inputAmount) > Number.MAX_SAFE_INTEGER / 100,
        ),
      ).toBe(true);
      await repairAndRetry(
        page,
        async () => {
          await queryRows(
            `UPDATE buy_crypto
             SET "inputAmount" = 123.45, "inputReferenceAmount" = 123.45,
                 "amountInChf" = 123.45, "amountInEur" = 123.45
             WHERE id = $1`,
            [aboveLimit.buyCryptoId],
          );
          await queryRows(`UPDATE bank_tx SET amount = 123.45 WHERE id = $1`, [aboveLimit.bankTxId]);
          await queryRows(`UPDATE transaction SET "amountInChf" = 123.45 WHERE id = $1`, [aboveLimit.transactionId]);
        },
        /Transactions\s*1/u,
        /Total volume\s*123\.45 CHF/u,
      );
    } finally {
      await cleanupDedicatedPartner(partner);
    }
  });

  test('recovers when a full page adds no new payment', async ({ page }) => {
    test.slow();
    let partner: DedicatedPartner | undefined;
    let batch: Awaited<ReturnType<typeof createCompletedBuyBatch>> | undefined;
    try {
      partner = await createDedicatedPartner(stagnantPagePartnerWallet, 'partner-dashboard-stagnant-page');
      const createdBatch = await createCompletedBuyBatch({
        tag: 'partner-dashboard-stagnant-page',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        count: 1000,
        sameDate: true,
      });
      batch = createdBatch;
      const observedPayments: Array<Promise<{ status: number; payments: Array<{ id?: unknown }> }>> = [];
      page.on('response', (response) => {
        if (new URL(response.url()).pathname !== '/v2/kyc/client/payments') return;
        observedPayments.push(
          response.json().then((payments: Array<{ id?: unknown }>) => ({ status: response.status(), payments })),
        );
      });
      await signIn(page, partner.wallet);
      await expect.poll(() => observedPayments.length).toBeGreaterThanOrEqual(2);
      expect(observedPayments).toHaveLength(2);
      const [firstPage, secondPage] = await Promise.all(observedPayments);
      for (const pageResponse of [firstPage, secondPage]) {
        expect(pageResponse.status).toBe(200);
        expect(pageResponse.payments).toHaveLength(1000);
      }
      const firstIds = new Set(firstPage.payments.map(({ id }) => id));
      const secondIds = new Set(secondPage.payments.map(({ id }) => id));
      expect(firstIds.size).toBe(1000);
      expect(secondIds.size).toBe(1000);
      expect([...secondIds].every((id) => firstIds.has(id))).toBe(true);
      await repairAndRetry(
        page,
        () => resizeCompletedBuyBatch(createdBatch.uidPrefix, 999),
        /Transactions\s*999/u,
        /Total volume\s*999\.00 CHF/u,
      );
    } finally {
      try {
        if (batch) await resizeCompletedBuyBatch(batch.uidPrefix, 0);
      } finally {
        if (partner) await cleanupDedicatedPartner(partner);
      }
    }
  });

  test('recovers after more than thirty full advancing payment pages', async ({ page }) => {
    test.setTimeout(180_000);
    let partner: DedicatedPartner | undefined;
    let batch: Awaited<ReturnType<typeof createCompletedBuyBatch>> | undefined;
    try {
      partner = await createDedicatedPartner(pageLimitPartnerWallet, 'partner-dashboard-page-limit');
      const createdBatch = await createCompletedBuyBatch({
        tag: 'partner-dashboard-page-limit',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        count: 30_001,
      });
      batch = createdBatch;
      let successfulPaymentResponses = 0;
      page.on('response', (response) => {
        if (response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments') {
          successfulPaymentResponses += 1;
        }
      });
      await signIn(page, partner.wallet);
      await expect.poll(() => successfulPaymentResponses, { timeout: 120_000 }).toBeGreaterThanOrEqual(30);
      await repairAndRetry(
        page,
        () => resizeCompletedBuyBatch(createdBatch.uidPrefix, 2),
        /Transactions\s*2/u,
        /Total volume\s*2\.00 CHF/u,
        120_000,
      );
    } finally {
      try {
        if (batch) await resizeCompletedBuyBatch(batch.uidPrefix, 0);
      } finally {
        if (partner) await cleanupDedicatedPartner(partner);
      }
    }
  });

  test('keeps two payments created within the same millisecond at a page boundary', async ({ page }) => {
    test.slow();
    let partner: DedicatedPartner | undefined;
    let batch: Awaited<ReturnType<typeof createCompletedBuyBatch>> | undefined;
    try {
      partner = await createDedicatedPartner(subMillisecondPartnerWallet, 'partner-dashboard-sub-millisecond');
      const createdBatch = await createCompletedBuyBatch({
        tag: 'partner-dashboard-sub-millisecond',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        count: 1001,
        subMillisecondTie: true,
      });
      batch = createdBatch;
      const observedPayments: Array<Promise<{ status: number; payments: Array<{ id?: unknown }> }>> = [];
      page.on('response', (response) => {
        if (new URL(response.url()).pathname !== '/v2/kyc/client/payments') return;
        observedPayments.push(
          response.json().then((payments: Array<{ id?: unknown }>) => ({ status: response.status(), payments })),
        );
      });

      await signIn(page, partner.wallet);
      await page.getByTestId('lang-en').click();
      await expect.poll(() => observedPayments.length).toBeGreaterThanOrEqual(2);
      expect(observedPayments).toHaveLength(2);
      const [firstPage, secondPage] = await Promise.all(observedPayments);
      expect(firstPage.status).toBe(200);
      expect(secondPage.status).toBe(200);
      expect(firstPage.payments).toHaveLength(1000);
      const firstIds = new Set(firstPage.payments.map(({ id }) => id));
      const secondIds = new Set(secondPage.payments.map(({ id }) => id));
      expect(firstIds.size).toBe(1000);
      expect([...secondIds].filter((id) => !firstIds.has(id))).toHaveLength(1);
      await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*1,001/u, {
        timeout: PAGED_PAYMENTS_LOAD_TIMEOUT_MS,
      });
      await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*1,001\.00 CHF/u);
    } finally {
      try {
        if (batch) await resizeCompletedBuyBatch(batch.uidPrefix, 0);
      } finally {
        if (partner) await cleanupDedicatedPartner(partner);
      }
    }
  });

  test('loads all 1,001 payments through the real paged API', async ({ page }) => {
    test.slow();
    const partner = await createDedicatedPartner(pagingPartnerWallet, 'partner-dashboard-paging');
    const uidPrefix = `E2EPDPAGING${partner.customerId}`;

    try {
      const buy = await createBuy(partner.customerJwt);
      if (buy.assetId === undefined) throw new Error('paging buy route returned no asset id');
      await queryRows(
        `INSERT INTO transaction
           ("sourceType", type, uid, "amountInChf", assets, "amlCheck", "userId", "userDataId", created,
            "eventDate", "outputDate")
         SELECT 'BankTx', 'BuyCrypto', $1 || series::text, 1, 'CHF', 'Pass', $2, $3,
                NOW() - series * INTERVAL '1 minute',
                NOW() - series * INTERVAL '1 minute', NOW() - series * INTERVAL '1 minute'
         FROM generate_series(1, 1001) AS series`,
        [uidPrefix, partner.customerId, partner.customerDataId],
      );
      await queryRows(
        `INSERT INTO bank_tx
           ("accountServiceRef", amount, currency, "creditDebitIndicator", iban, type, "bookingDate", "valueDate", "transactionId", name)
         SELECT 'e2e-paging-' || transaction.id::text, 1, 'CHF', 'CRDT', NULL, 'BuyCrypto',
                transaction."eventDate", transaction."eventDate", transaction.id, 'E2E Sender'
         FROM generate_series(1, 1001) AS series
         JOIN transaction ON transaction.uid = $1 || series::text`,
        [uidPrefix],
      );
      await queryRows(
        `INSERT INTO buy_crypto
           ("transactionId", "bankTxId", "buyId", version, status, "isComplete", "amlPostProcessed", "amlCheck",
            "inputAmount", "inputAsset", "inputReferenceAmount", "inputReferenceAsset", "amountInChf", "amountInEur",
            "outputAmount", "outputAssetId", "outputReferenceAmount", "outputReferenceAssetId", "outputDate", "txId")
         SELECT transaction.id, bank_tx.id, $2, 1, 'Complete', true, true, 'Pass', 1, 'CHF', 1, 'CHF', 1, 1,
                0.001, $3, 0.001, $4, transaction."outputDate", '0xe2epaging' || transaction.id::text
         FROM generate_series(1, 1001) AS series
         JOIN transaction ON transaction.uid = $1 || series::text
         JOIN bank_tx ON bank_tx."transactionId" = transaction.id`,
        [uidPrefix, buy.buyId, buy.assetId, buy.assetId],
      );

      const paymentRequests: string[] = [];
      let successfulPaymentResponses = 0;
      page.on('request', (request) => {
        if (request.method() === 'GET' && new URL(request.url()).pathname === '/v2/kyc/client/payments') {
          paymentRequests.push(request.url());
        }
      });
      page.on('response', (response) => {
        if (response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments') {
          successfulPaymentResponses += 1;
        }
      });
      await signIn(page, partner.wallet);
      await page.getByTestId('lang-en').click();
      await Promise.all([
        expect
          .poll(() => successfulPaymentResponses, { timeout: PAGED_PAYMENTS_LOAD_TIMEOUT_MS })
          .toBeGreaterThanOrEqual(2),
        expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*1,001/u, {
          timeout: PAGED_PAYMENTS_LOAD_TIMEOUT_MS,
        }),
      ]);
      expect(paymentRequests.length).toBeGreaterThanOrEqual(2);
    } finally {
      await queryRows(
        `DELETE FROM buy_crypto WHERE "transactionId" IN (SELECT id FROM transaction WHERE uid LIKE $1)`,
        [`${uidPrefix}%`],
      );
      await queryRows(`DELETE FROM bank_tx WHERE "transactionId" IN (SELECT id FROM transaction WHERE uid LIKE $1)`, [
        `${uidPrefix}%`,
      ]);
      await queryRows(`DELETE FROM transaction WHERE uid LIKE $1`, [`${uidPrefix}%`]);
      await cleanupDedicatedPartner(partner);
    }
  });

  test('recovers from a real partner-scoped payments error when Retry is clicked', async ({ page }) => {
    const partner = await createDedicatedPartner(recoverableErrorPartnerWallet, 'partner-dashboard-retry');

    try {
      const malformedPayment = await createTransaction({
        tag: 'partner-dashboard-retry',
        state: 'completed_buy',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        amount: 321,
        inputAsset: 'E2E-NOFIAT',
      });
      if (malformedPayment.buyCryptoId === undefined) {
        throw new Error('recoverable-error buy_crypto row was not inserted');
      }
      // This starting row makes the real API mapper fail because it has neither cryptoInputId nor a resolvable fiat.
      const failedPayments = page.waitForResponse(
        (response) => response.status() === 500 && new URL(response.url()).pathname === '/v2/kyc/client/payments',
      );
      await signIn(page, partner.wallet);
      expect((await failedPayments).status()).toBe(500);
      await expect(page.getByTestId('dashboard-error')).toBeVisible();
      const retry = page.getByRole('button', { name: /try again|wiederholen/i });
      await expect(retry).toBeVisible();

      await queryRows(`UPDATE buy_crypto SET "inputAsset" = 'CHF', "inputReferenceAsset" = 'CHF' WHERE id = $1`, [
        malformedPayment.buyCryptoId,
      ]);
      const recoveredPayments = page.waitForResponse(
        (response) => response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments',
      );
      await retry.click();
      expect((await recoveredPayments).status()).toBe(200);
      await page.getByTestId('lang-en').click();
      await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*1/u);
      await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*321\.00 CHF/u);
    } finally {
      await cleanupDedicatedPartner(partner);
    }
  });

  test('accepts a KycClientCompany wallet and shows only its payment', async ({ page }) => {
    const partner = await createDedicatedPartner(kycClientPartnerWallet, 'partner-dashboard-kyc-client', true);

    try {
      await createTransaction({
        tag: 'partner-dashboard-kyc-client',
        state: 'completed_buy',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        amount: 246,
        inputAsset: 'CHF',
      });
      const paymentsResponse = page.waitForResponse(
        (response) => response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments',
      );
      await signIn(page, partner.wallet);
      const apiPayments = (await (await paymentsResponse).json()) as Array<{ inputAmount?: unknown }>;
      expect(apiPayments).toHaveLength(1);
      expect(Number(apiPayments[0].inputAmount)).toBe(246);
      await page.getByTestId('lang-en').click();
      await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*1/u);
      await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*246\.00 CHF/u);
      await expect(page.getByTestId('kpi-volume')).not.toContainText('1,250');
      await expect(page.getByTestId('kpi-volume')).not.toContainText('7,777');
    } finally {
      await cleanupDedicatedPartner(partner);
    }
  });

  test('counts a completed swap without adding it to fiat volume', async ({ page }) => {
    const partner = await createDedicatedPartner(completedSwapPartnerWallet, 'partner-dashboard-completed-swap');

    try {
      const completedBuy = await createTransaction({
        tag: 'partner-dashboard-swap-buy',
        state: 'completed_buy',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        amount: 100,
        inputAsset: 'CHF',
      });
      if (completedBuy.buyCryptoId === undefined) throw new Error('completed buy_crypto row was not inserted');
      const buyOutput = await queryOne<{ name: string; blockchain: string }>(
        `SELECT asset.name, asset.blockchain
         FROM buy_crypto
         JOIN asset ON asset.id = buy_crypto."outputAssetId"
         WHERE buy_crypto.id = $1`,
        [completedBuy.buyCryptoId],
      );
      if (!buyOutput) throw new Error('completed buy output asset was not found');
      const swapInput = await queryOne<{ name: string; blockchain: string }>(
        `SELECT asset.name, asset.blockchain
         FROM asset
         WHERE asset.blockchain IS NOT NULL
           AND asset.blockchain <> $1
           AND EXISTS (
             SELECT 1
             FROM deposit
             LEFT JOIN deposit_route ON deposit_route."depositId" = deposit.id
             WHERE deposit_route.id IS NULL
               AND deposit.blockchains LIKE '%' || asset.blockchain || '%'
           )
         ORDER BY asset.id ASC
         LIMIT 1`,
        [buyOutput.blockchain],
      );
      if (!swapInput) throw new Error(`no swap input asset differs from buy blockchain ${buyOutput.blockchain}`);
      await createTransaction({
        tag: 'partner-dashboard-completed-swap',
        state: 'completed_swap',
        userId: partner.customerId,
        userDataId: partner.customerDataId,
        jwt: partner.customerJwt,
        amount: 1,
        swapInputAsset: swapInput.name,
        swapInputBlockchain: swapInput.blockchain,
      });

      const paymentsResponse = page.waitForResponse(
        (response) => response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments',
      );
      await signIn(page, partner.wallet);
      const apiPayments = (await (await paymentsResponse).json()) as Array<{
        inputAsset?: unknown;
        inputBlockchain?: unknown;
        outputAsset?: unknown;
        outputBlockchain?: unknown;
        type?: unknown;
      }>;
      expect(apiPayments).toHaveLength(2);
      const swapPayments = apiPayments.filter(({ type }) => type === 'Swap');
      expect(swapPayments).toHaveLength(1);
      expect(swapPayments[0]).toMatchObject({
        inputAsset: swapInput.name,
        inputBlockchain: swapInput.blockchain,
      });
      const buyPayment = apiPayments.find(({ type }) => type === 'Buy');
      if (!buyPayment) throw new Error('completed buy was not returned by the payments API');
      const buyAssetLabel = `${String(buyPayment.outputAsset)} (${String(buyPayment.outputBlockchain)})`;
      const swapAssetLabel = `${swapInput.name} (${swapInput.blockchain})`;
      expect(swapAssetLabel).not.toBe(buyAssetLabel);

      await page.getByTestId('lang-en').click();
      await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*2/u);
      await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*100\.00 CHF/u);
      await expect(page.getByTestId('kpi-avg')).toHaveText(/Average transaction volume\s*100\.00 CHF/u);
      expect(await breakdownRows(page, 'bars-assets')).toEqual([
        [buyAssetLabel, '100.00 CHF', '(1)'],
        [swapAssetLabel, '0.00 CHF', '(1)'],
      ]);
      expect(await breakdownRows(page, 'bars-blockchains')).toEqual([
        [String(buyPayment.outputBlockchain), '100.00 CHF', '(1)'],
        [swapInput.blockchain, '0.00 CHF', '(1)'],
      ]);
      expect(await breakdownRows(page, 'bars-payment-methods')).toEqual([
        ['Bank transfer', '100.00 CHF', '(1)'],
        ['On-chain', '0.00 CHF', '(1)'],
      ]);
      expect(await breakdownRows(page, 'bars-fiat')).toEqual([['CHF', '100.00 CHF', '(1)']]);

      const chart = page.getByTestId('partner-metric-chart');
      await chart.getByRole('tab', { name: 'Transactions' }).click();
      await chart.getByRole('button', { name: 'Show as table' }).click();
      const table = chart.getByRole('table', { name: 'Transaction history' });
      await expect(table).toBeVisible();
      const headers = await table
        .locator('thead th')
        .evaluateAll((cells) => cells.map((cell) => cell.textContent?.trim() ?? ''));
      expect(headers).toEqual(['Date', 'Buy', 'Sell', 'Swap', 'Total']);
      const columns = await table
        .locator('tbody tr')
        .evaluateAll((rows) =>
          rows.map((row) => Array.from(row.querySelectorAll('td'), (cell) => Number(cell.textContent?.trim() ?? '0'))),
        );
      const swapColumn = headers.indexOf('Swap') - 1;
      const totalColumn = headers.indexOf('Total') - 1;
      expect(columns.reduce((sum, row) => sum + row[swapColumn], 0)).toBe(1);
      expect(columns.reduce((sum, row) => sum + row[totalColumn], 0)).toBe(2);
    } finally {
      await cleanupDedicatedPartner(partner);
    }
  });

  test('shows the not-registered message for an address that is no company address and stores no token', async ({
    page,
  }) => {
    await openWithWallet(page, unregisteredWallet);
    await page.getByRole('button', { name: /sign in with wallet|mit wallet anmelden/i }).click();
    await expect(page.getByRole('alert')).toContainText(/not linked to a partner account|keinem Partnerkonto/i);
    await expect(page.getByTestId('partner-dashboard-root')).toHaveCount(0);
    await expect.poll(() => browserStorageContains(page, 'dfx.authenticationToken')).toBe(false);
  });

  test('shows the generic failure when the real sign-in API rejects another key signature and stores no token', async ({
    page,
  }) => {
    await openWithWallet(page, companyWallet, () => undefined, unregisteredWallet);
    const responsePromise = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/v1/auth/signIn',
    );
    await page.getByRole('button', { name: /sign in with wallet|mit wallet anmelden/i }).click();
    expect((await responsePromise).status()).not.toBe(201);
    await expect(page.getByRole('alert')).toContainText(/sign-in failed|anmeldung fehlgeschlagen/i);
    await expect(page.getByTestId('partner-dashboard-root')).toHaveCount(0);
    await expect.poll(() => browserStorageContains(page, 'dfx.authenticationToken')).toBe(false);
  });

  test('shows the signature-rejected message when the injected wallet rejects with EIP-1193 code 4001', async ({
    page,
  }) => {
    const calls = await openWithWallet(page, companyWallet, () => ({ error: USER_REJECTION }));
    await page.getByRole('button', { name: /sign in with wallet|mit wallet anmelden/i }).click();
    await expect(page.getByRole('alert')).toContainText(/signature rejected|signatur abgelehnt/i);
    expect(calls).toContain('personal_sign');
  });

  test('shows the no-wallet message when no injected wallet is available', async ({ page }) => {
    await page.goto('/partner-dashboard');
    await page.getByRole('button', { name: /sign in with wallet|mit wallet anmelden/i }).click();
    await expect(page.getByRole('alert')).toContainText(/no browser wallet found|keine browser-wallet gefunden/i);
  });

  test('signs out to the company sign-in screen', async ({ page }) => {
    await signIn(page);
    await page.getByRole('button', { name: /sign out|abmelden/i }).click();
    await expect(page.getByRole('button', { name: /sign in with wallet|mit wallet anmelden/i })).toBeVisible();
    await expect(page.getByTestId('partner-dashboard-root')).toHaveCount(0);
  });

  test('returns to sign-in when the API denylist expires the company session', async ({ page }) => {
    // The API reloads jwtAddressDenylist every 30 seconds; both deny and restore polls need their own refresh window.
    test.setTimeout(180000);
    const { accessToken } = await signIn(page);
    expect(await paymentsStatus(accessToken)).toBe(200);

    try {
      await denyCompanySession();
      await expect
        .poll(() => paymentsStatus(accessToken), {
          timeout: 75000,
          intervals: [1000, 2000, 5000],
          message: 'company JWT to be denied after the jwtAddressDenylist cron refresh',
        })
        .toBe(401);

      await page.getByTestId('period-90').click();
      await expect(page.getByRole('alert')).toContainText(/session expired|sitzung abgelaufen/i);
      await expect(page.getByRole('button', { name: /sign in with wallet|mit wallet anmelden/i })).toBeVisible();
      await expect(page.getByTestId('partner-dashboard-root')).toHaveCount(0);
      expect(await browserStorageContains(page, accessToken)).toBe(false);
    } finally {
      await restoreJwtAddressDenylist();
      await expect
        .poll(() => paymentsStatus(accessToken), {
          timeout: 75000,
          intervals: [1000, 2000, 5000],
          message: 'company JWT to be accepted after restoring the jwtAddressDenylist setting',
        })
        .toBe(200);
    }
  });
});
