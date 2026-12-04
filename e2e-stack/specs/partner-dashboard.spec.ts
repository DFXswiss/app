/**
 * /partner-dashboard — a company wallet signs the API challenge with its real ethers key and the
 * browser loads that wallet's customer payments from the real API and database.
 *
 * Preconditions written by SQL: this spec inserts its own company `wallet`, attaches only its two
 * factory-created customers through `user.walletId`, and writes completed payment rows because partner onboarding
 * and the bank/chain processing jobs are disabled in this stack. Isolated wallets cover the tenant boundary,
 * KycClientCompany role, real API paging beyond 1,000 rows, and recovery from a real mapper failure. The
 * session-expiry case temporarily writes the company address to the `jwtAddressDenylist` setting and waits for the API
 * cron to reject the real token. The injected EIP-1193 provider stands in for the external browser-wallet extension.
 */

import type { Page } from '@playwright/test';
import { apiGet, expect, queryOne, queryRows, test, testWallet } from './fixtures';
import { cleanupCreatedData, createBuy, createTransaction, createUser } from './fixtures/factories';
import { injectWallet, USER_REJECTION, walletAnswers } from './fixtures/injected-wallet';

test.describe.configure({ mode: 'serial' });

const companyWallet = testWallet(900);
const unregisteredWallet = testWallet(901);
const otherPartnerWallet = testWallet(902);
const pagingPartnerWallet = testWallet(903);
const recoverableErrorPartnerWallet = testWallet(904);
const kycClientPartnerWallet = testWallet(905);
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
  sign: () => { error: typeof USER_REJECTION } | undefined = () => undefined,
): Promise<string[]> {
  const calls = await injectWallet(
    page,
    walletAnswers(wallet, {
      connected: () => false,
      requestAccounts: () => ({ result: [wallet.address] }),
      sign,
    }),
  );
  await page.goto('/partner-dashboard');
  await expect(page.getByRole('button', { name: /sign in with wallet|mit wallet anmelden/i })).toBeVisible();
  return calls;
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
    await page.getByTestId('lang-en').click();
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*2/u);
    await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*1,250\.00 CHF/u);
    expect(
      apiPayments.some(({ inputAmount, inputAsset }) => Number(inputAmount) === 7777 || inputAsset === 'USD'),
    ).toBe(false);
    await expect(page.getByTestId('bars-fiat')).not.toContainText('USD');
    await expect(page.getByTestId('bars-fiat')).not.toContainText('7,777');
    expect(calls).toContain('personal_sign');

    const stored = await page.evaluate((token) => {
      const values = [localStorage, sessionStorage].flatMap((storage) =>
        Array.from({ length: storage.length }, (_, index) => {
          const key = storage.key(index);
          return key ? [key, storage.getItem(key)] : [];
        }),
      );
      return values.includes(token);
    }, accessToken);
    expect(stored).toBe(false);
  });

  test('switches to the exact EUR money while keeping the transaction count', async ({ page }) => {
    await signIn(page);
    await page.getByTestId('lang-en').click();
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*2/u);
    await page.getByTestId('currency-eur').click();
    await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*980\.00 EUR/u);
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*2/u);
  });

  test('reloads a narrower period and excludes the older seeded payment', async ({ page }) => {
    await signIn(page);
    await page.getByTestId('lang-en').click();
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*2/u);

    const yearRequest = page.waitForResponse(
      (response) => response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments',
    );
    await page.getByTestId('period-365').click();
    const yearFrom = new URL((await yearRequest).url()).searchParams.get('from');
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*3/u);
    await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*1,625\.00 CHF/u);

    const quarterRequest = page.waitForResponse(
      (response) => response.status() === 200 && new URL(response.url()).pathname === '/v2/kyc/client/payments',
    );
    await page.getByTestId('period-90').click();
    const quarterFrom = new URL((await quarterRequest).url()).searchParams.get('from');
    if (!yearFrom || !quarterFrom) throw new Error('period request did not include a from parameter');
    expect(new Date(quarterFrom).getTime()).toBeGreaterThan(new Date(yearFrom).getTime());
    await expect(page.getByTestId('kpi-transactions')).toHaveText(/Transactions\s*2/u);
    await expect(page.getByTestId('kpi-volume')).toHaveText(/Total volume\s*1,250\.00 CHF/u);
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
    expect(values).toContainEqual(['2', '0', '0', '2']);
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
                0.001, $3, 0.001, $3, transaction."outputDate", '0xe2epaging' || transaction.id::text
         FROM generate_series(1, 1001) AS series
         JOIN transaction ON transaction.uid = $1 || series::text
         JOIN bank_tx ON bank_tx."transactionId" = transaction.id`,
        [uidPrefix, buy.buyId, buy.assetId],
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

  test('shows the not-registered message for an address that is no company address and stores no token', async ({
    page,
  }) => {
    await openWithWallet(page, unregisteredWallet);
    await page.getByRole('button', { name: /sign in with wallet|mit wallet anmelden/i }).click();
    await expect(page.getByRole('alert')).toContainText(/not linked to a partner account|keinem Partnerkonto/i);
    await expect(page.getByTestId('partner-dashboard-root')).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(() =>
          [localStorage, sessionStorage].every((storage) => !storage.getItem('dfx.authenticationToken')),
        ),
      )
      .toBe(true);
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
      const stored = await page.evaluate(
        (token) =>
          [localStorage, sessionStorage].some((storage) =>
            Array.from({ length: storage.length }, (_, index) => {
              const key = storage.key(index);
              return key === token || (key !== null && storage.getItem(key) === token);
            }).some(Boolean),
          ),
        accessToken,
      );
      expect(stored).toBe(false);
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
