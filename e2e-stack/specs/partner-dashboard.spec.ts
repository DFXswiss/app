/**
 * /partner-dashboard — the real frontend signs the real API challenge and renders the real payment-summary response.
 * The injected EIP-1193 provider replaces the external extension; payment process rows are SQL-seeded because the
 * transaction-arrival jobs are disabled in this stack. Completed rows are SQL-dated relative to the run so the real
 * API proves its 30-, 90- and 365-day windows; one 400-day row must stay out of every result. The harness opens the
 * summary route (`!PartnerPaymentSummary` in DISABLED_PROCESSES of the api service in compose.yml).
 */

import type { Page, Response } from '@playwright/test';
import { expect, queryOne, queryRows, test, testWallet } from './fixtures';
import {
  cleanupCreatedData,
  createTransaction,
  createUser,
  trackRow,
  untrackRow,
  updateById,
  type CreateTransactionResult,
} from './fixtures/factories';
import { injectWallet, walletAnswers } from './fixtures/injected-wallet';

test.describe.configure({ mode: 'serial' });

const companyWallet = testWallet(900);
const wrongSigner = testWallet(901);
const otherCompanyWallet = testWallet(902);
const unregisteredCompanyWallet = testWallet(903);
const emptyCompanyWallet = testWallet(904);
const DISABLED_PROCESS_SETTING = 'disabledProcess';
const PARTNER_PAYMENT_SUMMARY_PROCESS = 'PartnerPaymentSummary';
const PROCESS_RESYNC_TIMEOUT_MS = 75_000;
const isNonZeroAmount = (amount: string): boolean => !/^[+-]?0*(\.0*)?$/.test(amount);

interface PaymentSummaryBreakdown {
  currency?: string;
  key: string;
  transactions: number;
  volume: string;
}

interface ExpectedBreakdown {
  key: string;
  transactions: number;
  volume: string;
}

interface SummaryTiming {
  beforeRequest: Date;
  responseArrived: Date;
}

interface PaymentSummary {
  assets: PaymentSummaryBreakdown[];
  averageVolume: string;
  blockchains: PaymentSummaryBreakdown[];
  buckets: Array<{
    from: string;
    to: string;
    volume: { buy: string; sell: string };
    transactions: { buy: number; sell: number; swap: number; total: number };
  }>;
  currency: string;
  fiats: PaymentSummaryBreakdown[];
  from: string;
  granularity: string;
  incompleteAmounts: number;
  paymentMethods: PaymentSummaryBreakdown[];
  to: string;
  transactions: number;
  volume: string;
}

interface SeededCustomer {
  id: number;
  dataId: number;
  jwt: string;
  previousWalletId: number;
}

type CountedTransactionType = 'buy' | 'sell' | 'swap';
type SummaryCurrency = 'CHF' | 'EUR' | 'USD';

interface CountedSeed {
  created: Date;
  type: CountedTransactionType;
  volume?: { amount: string; currency: SummaryCurrency };
}

let companyWalletId: number | undefined;
let otherCompanyWalletId: number | undefined;
let emptyCompanyWalletId: number | undefined;
let customers: SeededCustomer[] = [];
let countedSeeds: CountedSeed[] = [];

const ZURICH_DATE = new Intl.DateTimeFormat('en-CA', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'Europe/Zurich',
  year: 'numeric',
});
const ZURICH_DATE_TIME = new Intl.DateTimeFormat('en-CA', {
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
  minute: '2-digit',
  month: '2-digit',
  second: '2-digit',
  timeZone: 'Europe/Zurich',
  year: 'numeric',
});

function datePart(
  parts: Intl.DateTimeFormatPart[],
  type: 'year' | 'month' | 'day' | 'hour' | 'minute' | 'second',
): number {
  const part = parts.find((candidate) => candidate.type === type);
  if (!part) throw new Error(`Europe/Zurich formatter returned no ${type}`);
  return parseInt(part.value, 10);
}

function zurichDateParts(date: Date): { day: number; month: number; year: number } {
  const parts = ZURICH_DATE.formatToParts(date);
  return {
    year: datePart(parts, 'year'),
    month: datePart(parts, 'month'),
    day: datePart(parts, 'day'),
  };
}

function zurichMidnight(year: number, month: number, day: number): Date {
  const normalized = new Date(Date.UTC(year, month - 1, day));
  const targetAsUtc = Date.UTC(normalized.getUTCFullYear(), normalized.getUTCMonth(), normalized.getUTCDate());
  let midnight = targetAsUtc;
  for (let correction = 0; correction < 2; correction += 1) {
    const observed = ZURICH_DATE_TIME.formatToParts(new Date(midnight));
    const observedAsUtc = Date.UTC(
      datePart(observed, 'year'),
      datePart(observed, 'month') - 1,
      datePart(observed, 'day'),
      datePart(observed, 'hour'),
      datePart(observed, 'minute'),
      datePart(observed, 'second'),
    );
    midnight += targetAsUtc - observedAsUtc;
  }
  return new Date(midnight);
}

function zurichWindowStart(beforeRequest: Date, days: ExpectedSummary['days']): Date {
  const request = zurichDateParts(beforeRequest);
  return zurichMidnight(request.year, request.month, request.day - (days - 1));
}

function zurichPeriodOrdinal(date: Date, granularity: ExpectedSummary['granularity']): number {
  const { year, month, day } = zurichDateParts(date);
  if (granularity === 'month') return year * 12 + month - 1;
  const localDay = Date.UTC(year, month - 1, day) / 86_400_000;
  if (granularity === 'day') return localDay;
  const weekDay = new Date(localDay * 86_400_000).getUTCDay();
  return (localDay - ((weekDay + 6) % 7)) / 7;
}

function zurichBucketCount(from: Date, to: Date, granularity: ExpectedSummary['granularity']): number {
  return zurichPeriodOrdinal(to, granularity) - zurichPeriodOrdinal(from, granularity) + 1;
}

function expectedBucketStart(from: Date, granularity: ExpectedSummary['granularity'], index: number): Date {
  const { year, month, day } = zurichDateParts(from);
  if (granularity === 'day') return zurichMidnight(year, month, day + index);
  if (granularity === 'month') return zurichMidnight(year, month + index, 1);
  const localDay = Date.UTC(year, month - 1, day);
  const monday = new Date(localDay - ((new Date(localDay).getUTCDay() + 6) % 7) * 86_400_000);
  return zurichMidnight(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate() + index * 7);
}

function summaryTiming(response: Response, responseArrived: Date): SummaryTiming {
  return {
    beforeRequest: new Date(response.request().timing().startTime - 1),
    responseArrived,
  };
}

function displayMoney(value: string, currency: string): string {
  const [integer, fraction = ''] = value.split('.');
  return `${integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction.padEnd(2, '0')} ${currency}`;
}

function daysAgo(start: Date, days: number): Date {
  return new Date(start.getTime() - days * 86_400_000);
}

function detailedBucketLabel(bucketStart: Date, granularity: ExpectedSummary['granularity']): string {
  if (granularity === 'month') {
    return new Intl.DateTimeFormat('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'Europe/Zurich',
    }).format(bucketStart);
  }
  const options: Intl.DateTimeFormatOptions = {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Zurich',
  };
  const from = new Intl.DateTimeFormat('en-US', options).format(bucketStart);
  if (granularity === 'day') return from;
  const start = zurichDateParts(bucketStart);
  const to = new Intl.DateTimeFormat('en-US', options).format(zurichMidnight(start.year, start.month, start.day + 6));
  return `${from} – ${to}`;
}

async function dateTransaction(result: CreateTransactionResult, created: Date): Promise<void> {
  if (result.transactionId === undefined) throw new Error(`transaction ${result.uid} has no transaction id`);
  await updateById('transaction', result.transactionId, { created });
}

async function readDisabledProcessSetting(): Promise<string | null> {
  const row = await queryOne<{ value: string }>(`SELECT value FROM setting WHERE key = $1`, [DISABLED_PROCESS_SETTING]);
  return row?.value ?? null;
}

async function pauseProcessThroughSetting(previous: string | null, processName: string): Promise<void> {
  const listed: unknown = previous ? JSON.parse(previous) : [];
  if (!Array.isArray(listed)) {
    throw new Error(`setting ${DISABLED_PROCESS_SETTING} is not a JSON array: ${previous}`);
  }
  const paused = JSON.stringify([...listed.filter((name) => name !== processName), processName]);
  await queryRows(
    `INSERT INTO setting (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [DISABLED_PROCESS_SETTING, paused],
  );
}

async function restoreDisabledProcessSetting(previous: string | null): Promise<void> {
  if (previous === null) {
    await queryRows(`DELETE FROM setting WHERE key = $1`, [DISABLED_PROCESS_SETTING]);
  } else {
    await queryRows(`UPDATE setting SET value = $1 WHERE key = $2`, [previous, DISABLED_PROCESS_SETTING]);
  }
}

async function expectBreakdown(
  page: Page,
  testId: string,
  actual: PaymentSummary['assets'],
  expected: ExpectedBreakdown[],
  selectedCurrency: string,
): Promise<void> {
  const rendered = page.getByTestId(testId).getByTestId('bar-row');
  expect(actual.map(({ key, transactions, volume }) => ({ key, transactions, volume }))).toEqual(expected);
  await expect(rendered).toHaveCount(expected.length);
  for (const [index, row] of expected.entries()) {
    const label = row.key === 'bank-transfer' ? 'Bank transfer' : row.key === 'on-chain' ? 'On-chain' : row.key;
    await expect(rendered.nth(index).getByText(label, { exact: true })).toBeVisible();
    await expect(rendered.nth(index)).toContainText(
      displayMoney(row.volume, testId === 'bars-fiat' ? row.key : selectedCurrency),
    );
    await expect(rendered.nth(index)).toContainText(`(${row.transactions})`);
  }
}

async function insertCompanyWallet(address: string, sourceWalletId: number, tag: string): Promise<number> {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO wallet (name, address, "isKycClient", "amlRules", "exceptAmlRules", "autoTradeApproval")
     SELECT $1, $2, false, "amlRules", "exceptAmlRules", "autoTradeApproval"
     FROM wallet WHERE id = $3
     RETURNING id`,
    [`e2e-${tag}`, address, sourceWalletId],
  );
  if (!row) throw new Error(`${tag} company wallet could not be inserted`);
  trackRow('wallet', row.id);
  return row.id;
}

async function openWithWallet(page: Page, signer = companyWallet, address = companyWallet.address): Promise<string[]> {
  const calls = await injectWallet(
    page,
    walletAnswers(signer, {
      connected: () => false,
      requestAccounts: () => ({ result: [address] }),
    }),
  );
  await page.goto('/partner-dashboard?lang=en');
  await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toBeVisible();
  return calls;
}

function summaryResponse(page: Page): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && new URL(response.url()).pathname === '/v2/kyc/client/payments/summary',
  );
}

async function summaryStatusThroughFreshSignIn(page: Page): Promise<number> {
  await page.goto('/partner-dashboard?lang=en');
  await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toBeVisible();
  const loaded = summaryResponse(page);
  await page.getByRole('button', { name: 'Sign in with wallet' }).click();
  return (await loaded).status();
}

async function signIn(
  page: Page,
  signer = companyWallet,
  address = signer.address,
): Promise<{
  authSetCookie: string | undefined;
  calls: string[];
  response: Response;
  summary: PaymentSummary;
  timing: SummaryTiming;
  token: string;
}> {
  const calls = await openWithWallet(page, signer, address);
  const auth = page.waitForResponse(
    (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/v1/auth/signIn',
  );
  const loaded = summaryResponse(page);
  await page.getByRole('button', { name: 'Sign in with wallet' }).click();
  const authResponse = await auth;
  expect(authResponse.status()).toBe(201);
  const authSetCookie = (await authResponse.allHeaders())['set-cookie'];
  const authBody = (await authResponse.json()) as { accessToken?: unknown };
  if (typeof authBody.accessToken !== 'string') throw new Error('company sign-in returned no access token');
  const response = await loaded;
  const responseArrived = new Date();
  expect(response.status()).toBe(200);
  await expect(page.getByTestId('partner-dashboard-root')).toBeVisible();
  return {
    authSetCookie,
    calls,
    response,
    summary: (await response.json()) as PaymentSummary,
    timing: summaryTiming(response, responseArrived),
    token: authBody.accessToken,
  };
}

interface ExpectedSummaryBase {
  days: 30 | 90 | 365;
  currency: 'CHF' | 'EUR' | 'USD';
  volume: string;
  transactions: number;
  averageVolume: string;
  assets: ExpectedBreakdown[];
  fiats: ExpectedBreakdown[];
  blockchains: ExpectedBreakdown[];
  paymentMethods: ExpectedBreakdown[];
}

type ExpectedSummary =
  | (ExpectedSummaryBase & { granularity: 'day'; bucketCount: number })
  | (ExpectedSummaryBase & { granularity: 'week' | 'month' });

interface ExpectedBucket {
  start: Date;
  transactions: { buy: number; sell: number; swap: number; total: number };
  volume: { buy: string; sell: string };
}

function moneyCents(amount: string): number {
  if (!/^\d+\.\d{2}$/.test(amount)) throw new Error(`expected a two-decimal seed amount, got ${amount}`);
  const [integer, fraction = ''] = amount.split('.');
  return parseInt(integer, 10) * 100 + parseInt(fraction, 10);
}

function expectedBuckets(
  summary: Pick<PaymentSummary, 'from' | 'to'>,
  currency: SummaryCurrency,
  granularity: ExpectedSummary['granularity'],
): ExpectedBucket[] {
  const from = new Date(summary.from);
  const to = new Date(summary.to);
  const buckets = Array.from({ length: zurichBucketCount(from, to, granularity) }, (_, index) => ({
    start: expectedBucketStart(from, granularity, index),
    transactions: { buy: 0, sell: 0, swap: 0, total: 0 },
    volumeCents: { buy: 0, sell: 0 },
  }));

  for (const seed of countedSeeds) {
    if (seed.created < from || seed.created > to) continue;
    const index = zurichPeriodOrdinal(seed.created, granularity) - zurichPeriodOrdinal(from, granularity);
    const bucket = buckets[index];
    if (!bucket) throw new Error(`counted seed falls outside expected bucket index ${index}`);
    bucket.transactions[seed.type] += 1;
    bucket.transactions.total += 1;
    if (seed.volume?.currency === currency && (seed.type === 'buy' || seed.type === 'sell')) {
      bucket.volumeCents[seed.type] += moneyCents(seed.volume.amount);
    }
  }

  return buckets.map(({ start, transactions, volumeCents }) => ({
    start,
    transactions,
    volume: {
      buy: (volumeCents.buy / 100).toFixed(2),
      sell: (volumeCents.sell / 100).toFixed(2),
    },
  }));
}

const CHF_30_BREAKDOWNS: Pick<
  ExpectedSummary,
  'averageVolume' | 'assets' | 'fiats' | 'blockchains' | 'paymentMethods'
> = {
  averageVolume: '1250.00',
  assets: [{ key: 'ETH', volume: '1250.00', transactions: 1 }],
  fiats: [{ key: 'CHF', volume: '1250.00', transactions: 1 }],
  blockchains: [{ key: 'Ethereum', volume: '1250.00', transactions: 1 }],
  paymentMethods: [{ key: 'bank-transfer', volume: '1250.00', transactions: 1 }],
};
const CHF_LONG_BREAKDOWNS: Pick<
  ExpectedSummary,
  'averageVolume' | 'assets' | 'fiats' | 'blockchains' | 'paymentMethods'
> = {
  averageVolume: '875.00',
  assets: [{ key: 'ETH', volume: '1750.00', transactions: 2 }],
  fiats: [{ key: 'CHF', volume: '1750.00', transactions: 2 }],
  blockchains: [{ key: 'Ethereum', volume: '1750.00', transactions: 2 }],
  paymentMethods: [
    { key: 'bank-transfer', volume: '1250.00', transactions: 1 },
    { key: 'on-chain', volume: '500.00', transactions: 1 },
  ],
};
const EUR_BREAKDOWNS: Pick<ExpectedSummary, 'averageVolume' | 'assets' | 'fiats' | 'blockchains' | 'paymentMethods'> = {
  averageVolume: '980.00',
  assets: [{ key: 'ETH', volume: '980.00', transactions: 1 }],
  fiats: [{ key: 'EUR', volume: '980.00', transactions: 1 }],
  blockchains: [{ key: 'Ethereum', volume: '980.00', transactions: 1 }],
  paymentMethods: [{ key: 'on-chain', volume: '980.00', transactions: 1 }],
};
const USD_BREAKDOWNS: Pick<ExpectedSummary, 'averageVolume' | 'assets' | 'fiats' | 'blockchains' | 'paymentMethods'> = {
  averageVolume: '321.00',
  assets: [{ key: 'ETH', volume: '321.00', transactions: 1 }],
  fiats: [{ key: 'USD', volume: '321.00', transactions: 1 }],
  blockchains: [{ key: 'Ethereum', volume: '321.00', transactions: 1 }],
  paymentMethods: [{ key: 'bank-transfer', volume: '321.00', transactions: 1 }],
};

async function assertSummary(
  page: Page,
  response: Response,
  summary: PaymentSummary,
  expected: ExpectedSummary,
  timing: SummaryTiming,
): Promise<void> {
  const search = new URL(response.url()).searchParams;
  expect([...search.keys()].sort()).toEqual(['currency', 'days', 'granularity']);
  expect(Object.fromEntries(search)).toEqual({
    days: String(expected.days),
    currency: expected.currency,
    granularity: expected.granularity,
  });
  expect(search.has('from')).toBe(false);
  expect(search.has('to')).toBe(false);
  expect(summary).toMatchObject({
    currency: expected.currency,
    granularity: expected.granularity,
    volume: expected.volume,
    transactions: expected.transactions,
    averageVolume: expected.averageVolume,
    incompleteAmounts: 1,
  });
  const responseTo = new Date(summary.to);
  expect(responseTo.getTime()).toBeGreaterThanOrEqual(timing.beforeRequest.getTime());
  expect(responseTo.getTime()).toBeLessThanOrEqual(timing.responseArrived.getTime());
  expect(summary.from).toBe(zurichWindowStart(responseTo, expected.days).toISOString());
  const bucketOracle = expectedBuckets(summary, expected.currency, expected.granularity);
  const expectedBucketCount = bucketOracle.length;
  if (expected.granularity === 'day') {
    expect(expected.bucketCount).toBe(expected.days);
    expect(expectedBucketCount).toBe(expected.bucketCount);
  }
  expect(summary.buckets).toHaveLength(expectedBucketCount);
  for (const [index, oracle] of bucketOracle.entries()) {
    const bucket = summary.buckets[index];
    if (!bucket) throw new Error(`payment summary returned no bucket at index ${index}`);
    expect(bucket.volume).toEqual(oracle.volume);
  }
  expect(JSON.stringify(summary)).not.toContain('7777');
  expect(JSON.stringify(summary)).not.toContain('9999');
  await expect(page.getByTestId('kpi-volume')).toContainText(displayMoney(expected.volume, expected.currency));
  await expect(page.getByTestId('kpi-transactions')).toContainText(String(expected.transactions));
  await expect(page.getByTestId('kpi-avg')).toContainText(displayMoney(expected.averageVolume, expected.currency));
  await expectBreakdown(page, 'bars-assets', summary.assets, expected.assets, expected.currency);
  await expectBreakdown(page, 'bars-fiat', summary.fiats, expected.fiats, expected.currency);
  await expectBreakdown(page, 'bars-blockchains', summary.blockchains, expected.blockchains, expected.currency);
  await expectBreakdown(
    page,
    'bars-payment-methods',
    summary.paymentMethods,
    expected.paymentMethods,
    expected.currency,
  );

  // A new selection mounts the chart again with its table closed, so the volume table is opened for every summary.
  const volumeTab = page.getByRole('tab', { name: 'Volume' });
  if ((await volumeTab.getAttribute('aria-selected')) !== 'true') await volumeTab.click();
  const showTable = page.getByRole('button', { name: 'Show as table' });
  if (await showTable.isVisible()) await showTable.click();
  const table = page.getByRole('table', { name: 'Volume over time' });
  const rows = table.locator('tbody tr');
  await expect(rows).toHaveCount(expectedBucketCount);
  const populatedIndices = bucketOracle.flatMap((bucket, index) =>
    isNonZeroAmount(bucket.volume.buy) || isNonZeroAmount(bucket.volume.sell) ? [index] : [],
  );
  for (const index of populatedIndices) {
    const bucket = bucketOracle[index];
    if (!bucket) throw new Error(`bucket oracle returned no bucket at index ${index}`);
    await expect(rows.nth(index).locator('th, td')).toHaveText([
      detailedBucketLabel(bucket.start, expected.granularity),
      displayMoney(bucket.volume.buy, expected.currency),
      displayMoney(bucket.volume.sell, expected.currency),
    ]);
  }
  const zeroDisplay = displayMoney('0.00', expected.currency);
  const renderedNonZeroRows = await rows.evaluateAll(
    (rowElements, zero) =>
      rowElements.filter((row) =>
        Array.from(row.querySelectorAll('td'))
          .slice(0, 2)
          .some((cell) => cell.textContent?.trim() !== zero),
      ).length,
    zeroDisplay,
  );
  expect(renderedNonZeroRows).toBe(populatedIndices.length);
}

async function selectSummary(
  page: Page,
  click: () => Promise<void>,
  expected: ExpectedSummary,
): Promise<PaymentSummary> {
  const loaded = summaryResponse(page);
  await click();
  const response = await loaded;
  const responseArrived = new Date();
  expect(response.status()).toBe(200);
  const summary = (await response.json()) as PaymentSummary;
  await assertSummary(page, response, summary, expected, summaryTiming(response, responseArrived));
  return summary;
}

test.describe('Partner Wallets dashboard', () => {
  test.beforeAll(async () => {
    const testStartedAt = new Date();
    countedSeeds = [];
    const chf = await createUser({ tag: 'partner-summary-chf', kycLevel: 30 });
    const eur = await createUser({ tag: 'partner-summary-eur', kycLevel: 30 });
    const other = await createUser({ tag: 'partner-summary-other', kycLevel: 30 });
    const created = [chf, eur, other];
    const rows = await queryRows<{ id: number; walletId: number | null }>(
      `SELECT id, "walletId" AS "walletId" FROM "user" WHERE id = ANY($1::int[]) ORDER BY id`,
      [created.map(({ userId }) => userId)],
    );
    if (rows.length !== 3 || rows.some(({ walletId }) => walletId == null)) {
      throw new Error('payment summary customers do not all have source wallets');
    }
    const previousWallet = new Map(rows.map(({ id, walletId }) => [id, walletId as number]));
    customers = created.map(({ userId, userDataId, jwt }) => ({
      id: userId,
      dataId: userDataId,
      jwt,
      previousWalletId: previousWallet.get(userId) as number,
    }));

    companyWalletId = await insertCompanyWallet(
      companyWallet.address,
      customers[0].previousWalletId,
      'partner-summary',
    );
    otherCompanyWalletId = await insertCompanyWallet(
      otherCompanyWallet.address,
      customers[2].previousWalletId,
      'partner-summary-other',
    );
    emptyCompanyWalletId = await insertCompanyWallet(
      emptyCompanyWallet.address,
      customers[0].previousWalletId,
      'partner-summary-empty',
    );
    await queryRows(`UPDATE "user" SET "walletId" = $1 WHERE id = ANY($2::int[])`, [
      companyWalletId,
      [customers[0].id, customers[1].id],
    ]);
    await queryRows(`UPDATE "user" SET "walletId" = $1 WHERE id = $2`, [otherCompanyWalletId, customers[2].id]);

    const chfBuy = await createTransaction({
      tag: 'partner-summary-chf-buy',
      state: 'completed_buy',
      userId: customers[0].id,
      userDataId: customers[0].dataId,
      jwt: customers[0].jwt,
      amount: 1250,
      inputAsset: 'CHF',
    });
    const chfBuyCreated = daysAgo(testStartedAt, 2);
    await dateTransaction(chfBuy, chfBuyCreated);
    countedSeeds.push({ created: chfBuyCreated, type: 'buy', volume: { amount: '1250.00', currency: 'CHF' } });

    const chfSell = await createTransaction({
      tag: 'partner-summary-chf-sell',
      state: 'completed_sell',
      userId: customers[0].id,
      userDataId: customers[0].dataId,
      jwt: customers[0].jwt,
      amount: 0.5,
      sellOutputFiat: 'CHF',
    });
    const chfSellCreated = daysAgo(testStartedAt, 40);
    await dateTransaction(chfSell, chfSellCreated);
    countedSeeds.push({ created: chfSellCreated, type: 'sell', volume: { amount: '500.00', currency: 'CHF' } });

    const eurSell = await createTransaction({
      tag: 'partner-summary-eur-sell',
      state: 'completed_sell',
      userId: customers[1].id,
      userDataId: customers[1].dataId,
      jwt: customers[1].jwt,
      amount: 0.98,
      sellOutputFiat: 'EUR',
    });
    if (eurSell.sellId === undefined) throw new Error('EUR sell has no route');
    const eurSellRoute = await queryOne<{ currency: string }>(
      `SELECT fiat.name AS currency
       FROM deposit_route
       JOIN fiat ON fiat.id = deposit_route."fiatId"
       WHERE deposit_route.id = $1`,
      [eurSell.sellId],
    );
    expect(eurSellRoute?.currency).toBe('EUR');
    const eurSellCreated = daysAgo(testStartedAt, 200);
    await dateTransaction(eurSell, eurSellCreated);
    countedSeeds.push({ created: eurSellCreated, type: 'sell', volume: { amount: '980.00', currency: 'EUR' } });

    const usdBuy = await createTransaction({
      tag: 'partner-summary-usd-buy',
      state: 'completed_buy',
      userId: customers[1].id,
      userDataId: customers[1].dataId,
      jwt: customers[1].jwt,
      amount: 321,
      inputAsset: 'USD',
    });
    if (usdBuy.bankTxId === undefined) throw new Error('USD buy has no bank transaction');
    const usdBankTx = await queryOne<{ currency: string }>(`SELECT currency FROM bank_tx WHERE id = $1`, [
      usdBuy.bankTxId,
    ]);
    expect(usdBankTx?.currency).toBe('USD');
    const usdBuyCreated = daysAgo(testStartedAt, 2);
    await dateTransaction(usdBuy, usdBuyCreated);
    countedSeeds.push({ created: usdBuyCreated, type: 'buy', volume: { amount: '321.00', currency: 'USD' } });

    const oldBuy = await createTransaction({
      tag: 'partner-summary-old-buy',
      state: 'completed_buy',
      userId: customers[0].id,
      userDataId: customers[0].dataId,
      jwt: customers[0].jwt,
      amount: 9999,
      inputAsset: 'CHF',
    });
    await dateTransaction(oldBuy, daysAgo(testStartedAt, 400));

    const pending = await createTransaction({
      tag: 'partner-summary-pending',
      state: 'pending_sell',
      userId: customers[0].id,
      userDataId: customers[0].dataId,
      jwt: customers[0].jwt,
      amount: 0.25,
      sellOutputFiat: 'CHF',
    });
    await dateTransaction(pending, daysAgo(testStartedAt, 2));

    const swap = await createTransaction({
      tag: 'partner-summary-swap',
      state: 'completed_swap',
      userId: customers[0].id,
      userDataId: customers[0].dataId,
      jwt: customers[0].jwt,
      amount: 2,
    });
    const swapCreated = daysAgo(testStartedAt, 2);
    await dateTransaction(swap, swapCreated);
    countedSeeds.push({ created: swapCreated, type: 'swap' });

    const otherTenant = await createTransaction({
      tag: 'partner-summary-other-tenant',
      state: 'completed_buy',
      userId: customers[2].id,
      userDataId: customers[2].dataId,
      jwt: customers[2].jwt,
      amount: 7777,
      inputAsset: 'USD',
    });
    await dateTransaction(otherTenant, daysAgo(testStartedAt, 2));
  });

  test.afterAll(async () => {
    for (const customer of customers) {
      await queryRows(`UPDATE "user" SET "walletId" = $1 WHERE id = $2`, [customer.previousWalletId, customer.id]);
    }
    for (const id of [companyWalletId, otherCompanyWalletId, emptyCompanyWalletId]) {
      if (id === undefined) continue;
      await queryRows(`DELETE FROM wallet WHERE id = $1`, [id]);
      untrackRow('wallet', id);
    }
    const cleanup = await cleanupCreatedData();
    expect(cleanup.errors).toEqual([]);
  });

  test('renders every API-computed period, currency, granularity and metric option with tenant isolation', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    let summaryRequests = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/v2/kyc/client/payments/summary') summaryRequests += 1;
    });
    const signedIn = await signIn(page);
    expect(signedIn.calls.filter((method) => method === 'personal_sign')).toHaveLength(1);
    const storedAuth = await page.evaluate(() => ({
      local: Object.keys(localStorage)
        .map((key) => `${key}=${localStorage.getItem(key) ?? ''}`)
        .join('\n'),
      session: Object.keys(sessionStorage)
        .map((key) => `${key}=${sessionStorage.getItem(key) ?? ''}`)
        .join('\n'),
    }));
    expect(storedAuth.local).not.toContain(signedIn.token);
    expect(storedAuth.session).not.toContain(signedIn.token);
    for (const cookie of await page.context().cookies()) {
      expect(cookie.name).not.toContain(signedIn.token);
      expect(cookie.value).not.toContain(signedIn.token);
    }
    expect(signedIn.authSetCookie).toBeUndefined();
    await assertSummary(
      page,
      signedIn.response,
      signedIn.summary,
      {
        ...CHF_30_BREAKDOWNS,
        days: 30,
        currency: 'CHF',
        granularity: 'day',
        volume: '1250.00',
        transactions: 3,
        bucketCount: 30,
      },
      signedIn.timing,
    );
    await expect(page.getByTestId('incomplete-amounts-notice')).toHaveText(
      '1 completed payment has no amount and is counted but not included in the volume.',
    );
    await page.getByTestId('lang-de').click();
    await expect(page.getByTestId('partner-title')).toHaveText('Non-Custodial WalletPartner-Programm');
    await expect(page.getByTestId('kpi-volume')).toContainText(/1[\u2019']250\.00 CHF/);
    await expect(page.getByTestId('kpi-transactions')).toContainText('3');
    expect(summaryRequests).toBe(1);
    await page.getByTestId('lang-en').click();
    await expect(page.getByTestId('partner-title')).toHaveText('Non-Custodial WalletPartner Program');
    await expect(page.getByTestId('kpi-volume')).toContainText('1,250.00 CHF');

    await assertSummary(
      page,
      signedIn.response,
      signedIn.summary,
      {
        ...CHF_30_BREAKDOWNS,
        days: 30,
        currency: 'CHF',
        granularity: 'day',
        volume: '1250.00',
        transactions: 3,
        bucketCount: 30,
      },
      signedIn.timing,
    );

    const ninetyDay = await selectSummary(page, () => page.getByTestId('period-90').click(), {
      ...CHF_LONG_BREAKDOWNS,
      days: 90,
      currency: 'CHF',
      granularity: 'day',
      volume: '1750.00',
      transactions: 4,
      bucketCount: 90,
    });
    expect(ninetyDay.buckets.some((bucket) => isNonZeroAmount(bucket.volume.buy))).toBe(true);
    expect(ninetyDay.buckets.some((bucket) => isNonZeroAmount(bucket.volume.sell))).toBe(true);
    await selectSummary(page, () => page.getByTestId('period-365').click(), {
      ...CHF_LONG_BREAKDOWNS,
      days: 365,
      currency: 'CHF',
      granularity: 'day',
      volume: '1750.00',
      transactions: 5,
      bucketCount: 365,
    });
    await selectSummary(page, () => page.getByTestId('currency-eur').click(), {
      ...EUR_BREAKDOWNS,
      days: 365,
      currency: 'EUR',
      granularity: 'day',
      volume: '980.00',
      transactions: 5,
      bucketCount: 365,
    });
    await selectSummary(page, () => page.getByTestId('currency-usd').click(), {
      ...USD_BREAKDOWNS,
      days: 365,
      currency: 'USD',
      granularity: 'day',
      volume: '321.00',
      transactions: 5,
      bucketCount: 365,
    });
    await selectSummary(page, () => page.getByTestId('granularity-week').click(), {
      ...USD_BREAKDOWNS,
      days: 365,
      currency: 'USD',
      granularity: 'week',
      volume: '321.00',
      transactions: 5,
    });
    const monthly = await selectSummary(page, () => page.getByTestId('granularity-month').click(), {
      ...USD_BREAKDOWNS,
      days: 365,
      currency: 'USD',
      granularity: 'month',
      volume: '321.00',
      transactions: 5,
    });

    expect(summaryRequests).toBe(7);
    await page.getByRole('tab', { name: 'Transactions' }).click();
    expect(summaryRequests).toBe(7);
    const transactionTable = page.getByRole('table', { name: 'Transaction history' });
    const monthlyOracle = expectedBuckets(monthly, 'USD', 'month');
    expect(monthlyOracle.some(({ transactions }) => transactions.buy > 0)).toBe(true);
    expect(monthlyOracle.some(({ transactions }) => transactions.sell > 0)).toBe(true);
    const transactionRows = transactionTable.locator('tbody tr');
    await expect(transactionRows).toHaveCount(monthlyOracle.length);
    for (const [index, bucket] of monthlyOracle.entries()) {
      const row = transactionRows.nth(index);
      await expect(row.getByRole('rowheader')).toHaveText(detailedBucketLabel(bucket.start, 'month'));
      await expect(row.locator('td')).toHaveText([
        String(bucket.transactions.buy),
        String(bucket.transactions.sell),
        String(bucket.transactions.swap),
        String(bucket.transactions.total),
      ]);
    }
    const previous = await readDisabledProcessSetting();
    const probe = await page.context().newPage();
    await injectWallet(
      probe,
      walletAnswers(companyWallet, {
        connected: () => false,
        requestAccounts: () => ({ result: [companyWallet.address] }),
      }),
    );
    try {
      await pauseProcessThroughSetting(previous, PARTNER_PAYMENT_SUMMARY_PROCESS);
      await expect
        .poll(() => summaryStatusThroughFreshSignIn(probe), {
          timeout: PROCESS_RESYNC_TIMEOUT_MS,
          intervals: [2_000],
          message: 'the payment summary must answer HTTP 503 once the API has re-read disabledProcess',
        })
        .toBe(503);

      const failed = summaryResponse(page);
      await page.getByTestId('currency-chf').click();
      expect((await failed).status()).toBe(503);
      await expect(page.getByRole('alert')).toContainText('The WalletPartner statistics could not be loaded.');
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    } finally {
      try {
        await restoreDisabledProcessSetting(previous);
        await expect
          .poll(() => summaryStatusThroughFreshSignIn(probe), {
            timeout: PROCESS_RESYNC_TIMEOUT_MS,
            intervals: [2_000],
            message: 'the payment summary must answer HTTP 200 once disabledProcess is restored',
          })
          .toBe(200);
      } finally {
        await probe.close();
      }
    }

    const retried = summaryResponse(page);
    await page.getByRole('button', { name: 'Try again' }).click();
    const retriedResponse = await retried;
    const retryResponseArrived = new Date();
    expect(retriedResponse.status()).toBe(200);
    await assertSummary(
      page,
      retriedResponse,
      (await retriedResponse.json()) as PaymentSummary,
      {
        ...CHF_LONG_BREAKDOWNS,
        days: 365,
        currency: 'CHF',
        granularity: 'month',
        volume: '1750.00',
        transactions: 5,
      },
      summaryTiming(retriedResponse, retryResponseArrived),
    );

    const requestsBeforeSignOut = summaryRequests;
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toBeVisible();
    await page.waitForTimeout(500);
    expect(summaryRequests).toBe(requestsBeforeSignOut);
  });

  test('shows the empty period for a signed-in company without customers', async ({ page }) => {
    const signedIn = await signIn(page, emptyCompanyWallet);
    expect(signedIn.response.status()).toBe(200);
    expect(signedIn.summary).toMatchObject({ transactions: 0, volume: '0.00' });
    await expect(page.getByTestId('dashboard-empty')).toHaveText('No data is available for this period.');
  });

  test('rejects a signature made by a different key and never requests the summary', async ({ page }) => {
    await openWithWallet(page, wrongSigner);
    let summaryRequests = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/v2/kyc/client/payments/summary') summaryRequests += 1;
    });
    const auth = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/v1/auth/signIn',
    );
    await page.getByRole('button', { name: 'Sign in with wallet' }).click();
    expect((await auth).status()).toBe(401);
    await expect(page.getByRole('alert')).toHaveText('Sign-in failed. Please try again.');
    expect(summaryRequests).toBe(0);
  });

  test('rejects an unregistered company wallet in the challenge and never requests the summary', async ({ page }) => {
    await openWithWallet(page, unregisteredCompanyWallet, unregisteredCompanyWallet.address);
    let summaryRequests = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/v2/kyc/client/payments/summary') summaryRequests += 1;
    });
    const challenge = page.waitForResponse(
      (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/auth/challenge',
    );
    await page.getByRole('button', { name: 'Sign in with wallet' }).click();
    const challengeResponse = await challenge;
    expect(new URL(challengeResponse.url()).searchParams.get('address')?.toLowerCase()).toBe(
      unregisteredCompanyWallet.address.toLowerCase(),
    );
    expect(challengeResponse.status()).toBe(400);
    await expect(page.getByRole('alert')).toHaveText('This address is not linked to a WalletPartner account.');
    expect(summaryRequests).toBe(0);
  });
});
